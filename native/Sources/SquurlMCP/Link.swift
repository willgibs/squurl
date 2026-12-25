import Foundation
import SquurlIPC
import SquurlModels

/// What the shim needs from the running app: one connection to the app's socket as a client of
/// kind `agent` (`docs/protocols/socket.md`). The socket lane implements it; tests use a fake
/// and an adapter over an in-process `Core`.
///
/// Rules for implementations:
/// - Never launch the app. A failed connect is `.appNotRunning`.
/// - Connect lazily, on the first `connect()`, and again on the next `connect()` after a drop.
/// - `send` never re-sends a request after it was written, and always returns a response
///   envelope: a drop, `bye` or refusal while the request is unanswered becomes an error
///   envelope with the request's id (APP_NOT_RUNNING retryable for `quitting`,
///   `library_changed` or a close without `bye`; ACCESS_DENIED with `details.reason` for
///   `revoked` and `agents_off`).
/// - Control lines (`batch`, `state`, `scopes`) update the session `connect()` returns; a
///   `batch` line is applied before the response that follows it is returned.
public protocol CoreLink: Sendable {
    /// Connects if not connected, and says where the connection stands now. Cheap when
    /// connected: it returns the latest session facts (batch, pause, scopes).
    func connect() async -> LinkState

    /// What this client may do as the service has it this moment, for before it is refused by the
    /// session's copy, which can be a moment old when the person has just allowed more. Nothing is asked
    /// of the library.
    func scopesNow() async -> [API.Scope]

    /// Flow B (`socket.md`): asks the app to pair this client and waits for the user, at most
    /// `timeout`. Only called after `connect()` returned `.unpaired(canRequest: true)`.
    func requestPairing(scopes: [API.Scope], timeout: Duration) async -> LinkState

    /// Sends one Core API request envelope (UTF-8 JSON, one line, no `batchId`: the app files
    /// the request in this client's batch) and returns its response envelope.
    func send(_ envelope: Data) async -> Data

    /// Asks the app to stop a request (socket `cancel`); a late answer is ignored.
    func cancel(id: String) async

    /// Core API event envelopes (`changes`, `job.progress`) for this client, while connected.
    func events() -> AsyncStream<Data>

    /// Closes the connection. Later calls may reconnect.
    func close() async
}

extension CoreLink {
    /// For a link whose session is never old.
    public func scopesNow() async -> [API.Scope] {
        guard case .connected(let session) = await connect() else { return [] }
        return session.scopes
    }
}

/// Where the connection to the app stands.
public enum LinkState: Sendable, Hashable {
    /// Paired and connected (`welcome`); requests may still fail with ACCESS_DENIED `paused`.
    case connected(LinkSession)
    /// Squurl isn't running, or the socket refused the connection.
    case appNotRunning
    /// Squurl is open and did not come to answer in time. Nothing was asked of it yet.
    case busy
    /// No token, or an unknown one. `canRequest`: the client may ask the user to pair it.
    case unpaired(canRequest: Bool)
    /// The app refused this client (`refused` with `reason`), with a sentence written by the app
    /// for a person. Reasons include `revoked`, `denied`, `agents_off`, `client_mismatch`,
    /// `pairing_busy`, `pairing_timeout`, `label_taken`.
    case refused(reason: String, message: String)
    /// Squurl is open and no library is (`refused library_closed`): `why` when the app says it, and
    /// its sentence for a person.
    case noLibrary(why: LibraryMissing?, message: String)
}

/// The facts of a connected session (`welcome`, updated by control lines).
public struct LinkSession: Sendable, Hashable {
    public var clientID: ClientID
    public var clientName: String
    public var scopes: [API.Scope]
    public var libraryID: LibraryID
    public var libraryName: String
    /// The open library's folder, absolute with symbolic links resolved. Media paths must lie
    /// inside it.
    public var libraryRoot: String
    /// This client's current batch, or nil before its first write.
    public var batchID: BatchID?
    /// Paused, as last heard from the service. For display only: the service refuses each call
    /// itself (ACCESS_DENIED `paused`), and the shim never refuses on this copy.
    public var paused: Bool

    public init(
        clientID: ClientID, clientName: String, scopes: [API.Scope], libraryID: LibraryID,
        libraryName: String, libraryRoot: String, batchID: BatchID? = nil, paused: Bool = false
    ) {
        self.clientID = clientID
        self.clientName = clientName
        self.scopes = scopes
        self.libraryID = libraryID
        self.libraryName = libraryName
        self.libraryRoot = libraryRoot
        self.batchID = batchID
        self.paused = paused
    }
}

/// Who this shim is, for `hello`. The label names the credential file.
public struct ClientIdentity: Sendable, Hashable {
    public var label: String
    public var name: String

    public init(label: String, name: String) {
        self.label = label
        self.name = name
    }
}

/// `ClientIdentity` under a name no other module uses (SquurlIPC's service has its own, and the
/// module name `SquurlMCP` is shadowed by the enum of that name, so it cannot qualify it).
public typealias LinkIdentity = ClientIdentity

/// Makes the link once the shim knows who it is (from `--client` or the agent's `clientInfo`).
public typealias LinkFactory = @Sendable (ClientIdentity) -> any CoreLink
