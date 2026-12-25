import Darwin
import Foundation
import SquurlIPC
import SquurlMCP
import SquurlModels
import Synchronization

/// The real `CoreLink`: one connection to the running app's socket (`docs/protocols/socket.md`),
/// opened lazily and again after a drop. Used by `squurl mcp` (kind `agent`) and, with kind
/// `cli`, by the command-line commands. It never launches the app and never re-sends a request.
public final class SocketCoreLink: CoreLink {
    public struct Options: Sendable {
        public var location: SocketLocation
        /// `agent` for the MCP shim, `cli` for the command-line commands.
        public var kind: API.ClientKind
        /// Where the app writes `<label>.token` (`socket.md`, Credentials). With a socket
        /// override (debug builds only, `SQUURL_SOCKET`) the default follows the standard layout:
        /// `<support>/credentials` for a socket at `<support>/run/core.sock`, otherwise
        /// `credentials/` beside the socket, so a development app or a test never reads the real
        /// folder. Release builds have no override.
        public var credentialsFolder: String
        /// How long the app may take to answer `hello` (pairing waits longer, see
        /// `requestPairing`).
        public var handshakeTimeout: Duration
        /// How long one request may go unanswered before it is cancelled and answered with
        /// INTERNAL `timeout`.
        public var requestTimeout: Duration
        /// Event names asked for in `hello`.
        public var events: Set<String>
        /// Diagnostics (stderr in `squurl mcp`); never library text or tokens.
        public var log: @Sendable (String) -> Void

        public init(
            location: SocketLocation = .standard(), kind: API.ClientKind = .agent,
            credentialsFolder: String? = nil, handshakeTimeout: Duration = .seconds(10),
            requestTimeout: Duration = .seconds(120),
            events: Set<String> = ["changes", "job.progress"],
            log: @escaping @Sendable (String) -> Void = { _ in }
        ) {
            self.location = location
            self.kind = kind
            self.credentialsFolder =
                credentialsFolder
                ?? (location.override.map(Self.supportFolder(forSocket:))
                    ?? location.supportFolder) + "/credentials"
            self.handshakeTimeout = handshakeTimeout
            self.requestTimeout = requestTimeout
            self.events = events.intersection(SocketProtocol.clientEvents)
            self.log = log
        }

        /// The folder that holds `credentials/` for an overriding socket: `<support>` for the
        /// standard layout `<support>/run/core.sock` (what `squurl rpc --service <support>` and a
        /// development app serve), otherwise the socket's own folder.
        static func supportFolder(forSocket socket: String) -> String {
            let folder = (socket as NSString).deletingLastPathComponent
            guard (folder as NSString).lastPathComponent == "run" else { return folder }
            return (folder as NSString).deletingLastPathComponent
        }
    }

    public let identity: LinkIdentity
    public let options: Options
    private let state = Mutex(State())

    private struct State {
        var connection: Connection?
        /// Why the last connection ended, until there is a new one: a call that comes after says so
        /// (the person revoked this client, say), not that Squurl is closed.
        var ending: SocketClientError?
        var connecting: Task<LinkState, Never>?
        var subscribers: [Int: AsyncStream<Data>.Continuation] = [:]
        var nextSubscriber = 0
    }

    /// One open connection and the session facts its control lines keep current.
    fileprivate final class Connection: Sendable {
        let client: SocketClient
        let session: Mutex<LinkSession>

        init(client: SocketClient, session: LinkSession) {
            self.client = client
            self.session = Mutex(session)
        }
    }

    /// Control lines read before `connect` returned, held until the session exists.
    private final class Early: Sendable {
        let lines = Mutex<(connection: Connection?, held: [Data])>((nil, []))

        // Lines are applied under this lock, so they keep the order they were read in.
        func receive(_ line: Data) {
            lines.withLock { box in
                if let connection = box.connection {
                    SocketCoreLink.apply(line, to: connection)
                } else {
                    box.held.append(line)
                }
            }
        }

        func attach(_ connection: Connection) {
            lines.withLock { box in
                box.connection = connection
                for line in box.held { SocketCoreLink.apply(line, to: connection) }
                box.held = []
            }
        }
    }

    public init(identity: LinkIdentity, options: Options = Options()) {
        self.identity = identity
        self.options = options
    }

    // MARK: CoreLink

    public func connect() async -> LinkState {
        enum Next {
            case now(LinkState)
            case wait(Task<LinkState, Never>)
        }
        let next = state.withLock { state -> Next in
            if let connection = state.connection, !connection.client.isClosed {
                return .now(.connected(connection.session.withLock { $0 }))
            }
            state.ending = state.connection?.client.ending ?? state.ending
            state.connection = nil
            if let connecting = state.connecting { return .wait(connecting) }
            let task = Task { await self.open(pair: nil) }
            state.connecting = task
            return .wait(task)
        }
        switch next {
        case .now(let linkState): return linkState
        case .wait(let task): return await task.value
        }
    }

    /// From the `welcome` of a second connection, which closes again: the lines that tell the first one of
    /// a change may be on their way, and other calls of this shim go on over it.
    public func scopesNow() async -> [API.Scope] {
        guard case .connected(let session) = await connect() else { return [] }
        do throws(SocketClientError) {
            let client = try await SocketClient.connect(
                location: options.location, hello: hello(events: []),
                timeout: options.handshakeTimeout, pair: nil, pairingTimeout: .zero,
                onControl: { _ in })
            defer { client.close() }
            return client.welcome.client.scopes
        } catch {
            return session.scopes
        }
    }

    public func requestPairing(scopes: [API.Scope], timeout: Duration) async -> LinkState {
        let line: [String: Any] = [
            "control": "pair", "kind": options.kind.rawValue, "label": identity.label,
            "name": identity.name, "scopes": scopes.map(\.rawValue),
        ]
        let pair = (try? JSONSerialization.data(withJSONObject: line)) ?? Data()
        return await open(pair: (pair, timeout))
    }

    public func send(_ envelope: Data) async -> Data {
        let id = Self.requestID(envelope)
        let (open, ending) = state.withLock { ($0.connection, $0.ending) }
        guard let connection = open, !connection.client.isClosed else {
            if let ended = open?.client.ending ?? ending, ended.code == .accessDenied {
                return Self.errorEnvelope(
                    id: id, code: ended.code, message: ended.description, reason: ended.reason)
            }
            return Self.errorEnvelope(
                id: id, code: .appNotRunning, message: "Squurl is not open.", retryable: true)
        }
        let client = connection.client
        let timeout = options.requestTimeout
        // The limit counts from before the write, on purpose: it bounds the caller's whole wait.
        // The write only queues the line (the connection's writer sends it), and an app that
        // does not drain the socket is an app that does not answer; counting from the end of
        // the write would leave that wait unbounded. 120 s carries 32 MiB many times over.
        // The request answers its own cancellation, so the group never waits on a stuck child.
        let outcome = await withTaskGroup(of: Result<Data, SocketClientError>?.self) { group in
            group.addTask {
                do throws(SocketClientError) {
                    return .success(try await client.request(envelope))
                } catch {
                    return .failure(error)
                }
            }
            group.addTask {
                try? await Task.sleep(for: timeout)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        switch outcome {
        case .success(let response):
            return response
        case .failure(let error):
            if error == .cancelled && Task.isCancelled {
                return Self.errorEnvelope(id: id, code: .internal, message: "canceled")
            }
            if client.isClosed { forget(connection) }
            return Self.errorEnvelope(
                id: id, code: error.code, message: error.description,
                retryable: error.retryable ? true : nil, reason: error.reason)
        case nil where Task.isCancelled:
            // The caller went away; the sleeping child ended first, not the time limit.
            return Self.errorEnvelope(id: id, code: .internal, message: "canceled")
        case nil:
            options.log("squurl: a request got no answer within \(timeout); canceled it")
            return Self.errorEnvelope(
                id: id, code: .internal, message: "Squurl did not answer in time.",
                reason: "timeout")
        }
    }

    public func cancel(id: String) async {
        state.withLock { $0.connection }?.client.cancel(id: id)
    }

    public func events() -> AsyncStream<Data> {
        let (stream, continuation) = AsyncStream.makeStream(of: Data.self)
        let key = state.withLock { state in
            defer { state.nextSubscriber += 1 }
            state.subscribers[state.nextSubscriber] = continuation
            return state.nextSubscriber
        }
        continuation.onTermination = { [weak self] _ in
            _ = self?.state.withLock { $0.subscribers.removeValue(forKey: key) }
        }
        return stream
    }

    public func close() async {
        let connection = state.withLock { state in
            defer { state.connection = nil }
            return state.connection
        }
        connection?.client.close()
    }

    // MARK: Connecting

    /// Opens a connection (closing any open one when pairing) and records it when it is welcomed.
    private func open(pair: (line: Data, timeout: Duration)?) async -> LinkState {
        defer { if pair == nil { state.withLock { $0.connecting = nil } } }
        if pair != nil { await close() }
        let early = Early()
        let client: SocketClient
        do throws(SocketClientError) {
            client = try await SocketClient.connect(
                location: options.location, hello: hello(events: options.events),
                timeout: min(options.handshakeTimeout, pair?.timeout ?? options.handshakeTimeout),
                pair: pair?.line, pairingTimeout: pair?.timeout ?? .zero,
                onControl: { early.receive($0) })
        } catch {
            return failure(error, pairing: pair != nil)
        }
        let welcome = client.welcome
        let connection = Connection(
            client: client,
            session: LinkSession(
                clientID: ClientID(unchecked: welcome.client.id), clientName: welcome.client.name,
                scopes: welcome.client.scopes, libraryID: LibraryID(unchecked: welcome.library.id),
                libraryName: welcome.library.name, libraryRoot: welcome.library.root,
                batchID: welcome.client.batchID.map(BatchID.init(unchecked:)),
                paused: welcome.client.state == .paused))
        early.attach(connection)
        state.withLock { ($0.connection, $0.ending) = (connection, nil) }
        forwardEvents(of: client)
        return .connected(connection.session.withLock { $0 })
    }

    private func hello(events: Set<String>) -> SocketHello {
        SocketHello(
            kind: options.kind, label: identity.label, name: identity.name,
            token: Self.readToken(
                label: identity.label, folder: options.credentialsFolder, log: options.log),
            events: events)
    }

    private func failure(_ error: SocketClientError, pairing: Bool) -> LinkState {
        switch error {
        case .unpaired(let canRequest):
            return .unpaired(canRequest: canRequest)
        case .refused(let refusal) where refusal.reason == "library_closed":
            return .noLibrary(
                why: refusal.why.flatMap(LibraryMissing.init(rawValue:)), message: refusal.message)
        case .refused(let refusal):
            return .refused(reason: refusal.reason, message: refusal.message)
        case .closed(let reason?, let message) where reason == "agents_off" || reason == "revoked":
            return .refused(reason: reason, message: message ?? error.description)
        case .handshakeTimeout where pairing:
            // The prompt may still be showing in Squurl; the next call works once it is allowed.
            return .unpaired(canRequest: true)
        case .untrustedServer:
            options.log("squurl: the socket belongs to another user; not connecting")
            return .appNotRunning
        // It took the connection, so it is open. The second is what it says when this side was too slow.
        case .handshakeTimeout, .closed(reason: "hello_expected"?, _):
            options.log("squurl: could not connect: \(error)")
            return .busy
        default:
            if error != .appNotRunning { options.log("squurl: could not connect: \(error)") }
            return .appNotRunning
        }
    }

    private func forget(_ connection: Connection) {
        state.withLock { state in
            if state.connection === connection {
                (state.connection, state.ending) = (nil, connection.client.ending)
            }
        }
    }

    private func forwardEvents(of client: SocketClient) {
        Task { [weak self] in
            for await event in client.events {
                guard let self else { return }
                for subscriber in state.withLock({ Array($0.subscribers.values) }) {
                    subscriber.yield(event)
                }
            }
        }
    }

    /// Applies `batch`, `state` and `scopes` lines (`socket.md`); `bye` ends the connection in
    /// the client itself.
    fileprivate static func apply(_ line: Data, to connection: Connection) {
        guard let object = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else {
            return
        }
        connection.session.withLock { session in
            switch object["control"] as? String {
            case "batch":
                if let id = object["batchId"] as? String {
                    session.batchID = BatchID(unchecked: id)
                }
            case "state":
                if let value = object["state"] as? String { session.paused = value == "paused" }
            case "scopes":
                if let scopes = object["scopes"] as? [String] {
                    session.scopes = scopes.compactMap(API.Scope.init(rawValue:))
                }
            default: break
            }
        }
    }

    // MARK: Envelopes and credentials

    private struct Header: Decodable { var id: String? }

    /// The id of an envelope, also of one that cannot be read when a scan of its bytes is certain.
    static func requestID(_ envelope: Data) -> String? {
        let read =
            JSONGuard.check(envelope, maxBytes: .max) == nil
            ? (try? JSONDecoder().decode(Header.self, from: envelope))?.id : nil
        return read ?? JSONGuard.topLevelID(envelope)
    }

    /// A response envelope the link writes itself, for a request the app never answered.
    static func errorEnvelope(
        id: String?, code: API.ErrorCode, message: String, retryable: Bool? = nil,
        reason: String? = nil
    ) -> Data {
        var error: [String: Any] = ["code": code.rawValue, "message": message]
        if let retryable { error["retryable"] = retryable }
        if let reason { error["details"] = ["reason": reason] }
        let envelope: [String: Any] = ["status": "error", "id": id ?? NSNull(), "error": error]
        return (try? JSONSerialization.data(withJSONObject: envelope, options: [.sortedKeys]))
            ?? Data(#"{"status":"error","id":null,"error":{"code":"INTERNAL","message":"?"}}"#.utf8)
    }

    /// The token in `<folder>/<label>.token`, read as `socket.md` says, through `PrivateFile`:
    /// a valid label; the credentials folder and the file opened without following a link (the
    /// support folder above may be one); both this user's and writable by no group or other user;
    /// a regular file of at most 256 bytes. Anything else is no token; a refusal (not a missing
    /// file) is logged in one line naming the label and the reason, never a path or the token.
    static func readToken(
        label: String, folder: String, log: (String) -> Void = { _ in }
    ) -> String? {
        guard SocketProtocol.isValidLabel(label) else { return nil }
        let credentials = folder as NSString
        switch PrivateFile.read(
            supportFolder: credentials.deletingLastPathComponent,
            [credentials.lastPathComponent, label + ".token"], maxBytes: 256)
        {
        case .missing: return nil
        case .refused(let why):
            log("squurl: not using the \(label) token: \(why)")
            return nil
        case .data(let bytes):
            let token = String(decoding: bytes, as: UTF8.self)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return token.isEmpty ? nil : token
        }
    }
}
