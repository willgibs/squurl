import Foundation
import SquurlModels

/// One client's core session, as the host supplies it: shaped like `SquurlCore.Session`, so the
/// host can conform `Session` in one line without this module importing the core.
public protocol SocketSession: AnyObject, Sendable {
    /// Event envelopes for this client until `close()`.
    var events: AsyncStream<Data> { get }
    /// Runs one request envelope (UTF-8 JSON) and returns its response envelope. Called
    /// concurrently, up to `maxInFlight` at a time per session.
    func handle(_ request: Data) async -> Data
    /// Ends the event stream. Called once, after the connection ends and no request is running.
    func close()
}

/// Turns the credential in `hello` into a client identity or a refusal. Phase 2 implements it
/// over the pairing registry; tests use a fake.
///
/// `handshake` carries any exchange before `welcome`: the pairing flow sends `unpaired`, reads
/// `pair` (`receive(within:)`), sends `pairing`, waits for the person, sends `paired` and then
/// returns the identity, after which the transport sends `welcome`. A refusal is sent as
/// `refused` and the connection closes. The task is cancelled if the connection ends meanwhile
/// (server stopping, peer gone), so a pending prompt can be withdrawn.
public protocol SocketAuthenticator: Sendable {
    func authenticate(
        _ hello: SocketHello, peer: SocketPeer, handshake: SocketHandshake
    ) async -> SocketAuthentication
}

/// Opens the core session for an authenticated client, or refuses (`library_closed`,
/// `library_mismatch`).
public protocol SocketSessionProvider: Sendable {
    func openSession(
        for client: SocketClientIdentity, hello: SocketHello, peer: SocketPeer
    ) async -> SocketSessionOpening
}

public enum SocketAuthentication: Sendable {
    case client(SocketClientIdentity)
    case refused(SocketRefusal)
    /// The authenticator has sent its last line (`unpaired` with `canRequest: false`) or the
    /// peer has gone: the connection closes without another line.
    case closed
}

public enum SocketSessionOpening: Sendable {
    case opened(any SocketSession, library: SocketLibrary)
    case refused(SocketRefusal)
}

/// The process on the other end, read on accept. Only `userID` is checked; the pid and the
/// executable path are for the pairing prompt and the activity log.
public struct SocketPeer: Sendable, Hashable {
    public var userID: UInt32
    public var processID: Int32?
    public var executablePath: String?

    public init(userID: UInt32, processID: Int32?, executablePath: String?) {
        self.userID = userID
        self.processID = processID
        self.executablePath = executablePath
    }
}

/// Who the client is, as the registry knows it (sent back in `welcome`).
public struct SocketClientIdentity: Sendable, Hashable {
    public enum State: String, Sendable, Hashable { case active, paused }

    public var id: String
    public var label: String
    /// The name the user confirmed, not the one `hello` claimed.
    public var name: String
    public var kind: API.ClientKind
    public var scopes: [API.Scope]
    public var state: State
    public var batchID: String?

    public init(
        id: String, label: String, name: String, kind: API.ClientKind, scopes: [API.Scope],
        state: State = .active, batchID: String? = nil
    ) {
        self.id = id
        self.label = label
        self.name = name
        self.kind = kind
        self.scopes = scopes
        self.state = state
        self.batchID = batchID
    }
}

/// The open library, for `welcome`. `root` is sent to `agent` and `cli` sessions only.
public struct SocketLibrary: Sendable, Hashable {
    public var id: String
    public var name: String
    /// Absolute and symlink-resolved.
    public var root: String

    public init(id: String, name: String, root: String) {
        self.id = id
        self.name = name
        self.root = root
    }
}

/// A `refused` control line. `message` is written for a person; clients show it as is.
public struct SocketRefusal: Error, Sendable, Hashable {
    public var reason: String
    public var message: String
    /// Only with `protocol_unsupported`.
    public var supported: [Int]?
    /// Only with `library_closed`, when the app knows why (`LibraryMissing`): `disk_away`,
    /// `not_there` or `moving`. Then `message` says it for a person or an agent.
    public var why: String?

    public init(reason: String, message: String, supported: [Int]? = nil, why: String? = nil) {
        self.reason = reason
        self.message = message
        self.supported = supported
        self.why = why
    }
}
