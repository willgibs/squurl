import Foundation
import SquurlModels

/// The socket protocol's constants (`docs/protocols/socket.md`).
public enum SocketProtocol {
    /// The only socket protocol version.
    public static let version = 1
    /// The longest request line the app reads (the contract's `MAX_REQUEST_BYTES`).
    public static let maxFrameBytes = API.Limits.maxRequestBytes
    /// A line still unfinished at this length closes the connection (`frame_too_large`).
    public static let hardCapBytes = 64 * 1024 * 1024
    /// Unanswered requests allowed per session; more get LIBRARY_LOCKED `busy`.
    public static let maxInFlight = 64
    /// Events a client may ask for in `hello`; others are ignored (`agent.activity` and
    /// `client.presence` are for the interface only).
    public static let clientEvents: Set<String> = [
        "changes", "job.progress", "media.ready", "analysis.ready", "move.changed",
    ]
    /// Kinds that may connect; `app` and `phone` are refused `kind_not_allowed`.
    public static let socketKinds: Set<API.ClientKind> = [.agent, .cli, .extension]

    /// The contract's rule for a client's label, `^[a-z][a-z0-9-]{0,31}$`, checked byte by byte so
    /// that nothing outside ASCII slips through. It names the client's credential file too.
    public static func isValidLabel(_ label: String) -> Bool {
        let bytes = Array(label.utf8)
        guard (1...32).contains(bytes.count), (0x61...0x7A).contains(bytes[0]) else { return false }
        return bytes.allSatisfy {
            (0x61...0x7A).contains($0) || (0x30...0x39).contains($0) || $0 == 0x2D
        }
    }
}

/// A client's `hello`, after the transport's checks. Unknown keys are ignored. Every field is
/// a claim; only the authenticator decides what the token means.
public struct SocketHello: Sendable, Hashable, CustomStringConvertible {
    public var protocolVersion: Int
    public var apiVersion: String?
    public var kind: API.ClientKind
    public var label: String
    public var name: String
    public var token: String?
    /// Extension only: Chrome's caller origin.
    public var origin: String?
    /// Extension only: the browser that started the native host, when it could tell.
    public var browser: API.BrowserId?
    /// Requested events, already limited to `SocketProtocol.clientEvents`.
    public var events: Set<String>
    /// The library id the client expects, if any.
    public var library: String?

    public init(
        protocolVersion: Int = SocketProtocol.version, apiVersion: String? = API.version,
        kind: API.ClientKind, label: String, name: String, token: String? = nil,
        origin: String? = nil, browser: API.BrowserId? = nil, events: Set<String> = [],
        library: String? = nil
    ) {
        self.protocolVersion = protocolVersion
        self.apiVersion = apiVersion
        self.kind = kind
        self.label = label
        self.name = name
        self.token = token
        self.origin = origin
        self.browser = browser
        self.events = events
        self.library = library
    }

    /// Never prints the token.
    public var description: String {
        "hello(\(kind.rawValue) \(label), token: \(token == nil ? "none" : "present"))"
    }

    /// The `hello` line a client sends.
    public func encoded() -> Data {
        var client: [String: Any] = ["kind": kind.rawValue, "label": label, "name": name]
        if let token { client["token"] = token }
        if let origin { client["origin"] = origin }
        if let browser { client["browser"] = browser.rawValue }
        var object: [String: Any] = [
            "control": "hello", "protocol": protocolVersion, "client": client,
            "events": events.sorted(),
        ]
        if let apiVersion { object["apiVersion"] = apiVersion }
        if let library { object["library"] = library }
        return Control.serialize(object)
    }

    enum Parsed {
        case hello(SocketHello)
        /// Not a `hello`, or a `hello` this transport cannot read: `bye hello_expected`.
        case notHello
        case refused(SocketRefusal)
        /// Nested past the contract's depth limit, so refused unread: `bye frame_too_large`.
        case frameRefused(message: String)
    }

    /// Reads a client's first line. The protocol is checked first, since another protocol
    /// version may shape the rest differently.
    static func parse(_ line: Data) -> Parsed {
        // Before any parse: JSONSerialization recurses once per level, on a 512 KiB stack, so
        // 3 KB of brackets from any process of this user would end the app. The size is the
        // framer's (`helloMaxBytes`).
        if let refusal = JSONGuard.check(line, maxBytes: .max) {
            return .frameRefused(message: "The hello \(refusal).")
        }
        guard let object = Control.object(line), object["control"] as? String == "hello" else {
            return .notHello
        }
        guard let version = Control.integer(object["protocol"]) else { return .notHello }
        guard version == SocketProtocol.version else {
            return .refused(
                SocketRefusal(
                    reason: "protocol_unsupported", message: "Update Squurl or this tool.",
                    supported: [SocketProtocol.version]))
        }
        guard let client = object["client"] as? [String: Any],
            let kindName = client["kind"] as? String, let kind = API.ClientKind(rawValue: kindName)
        else { return .notHello }
        guard SocketProtocol.socketKinds.contains(kind) else {
            return .refused(
                SocketRefusal(
                    reason: "kind_not_allowed",
                    message: "This kind of client cannot connect to Squurl here."))
        }
        guard let label = client["label"] as? String, SocketProtocol.isValidLabel(label),
            let name = client["name"] as? String,
            (1...120).contains(
                name.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count)
        else { return .notHello }
        let token = client["token"] as? String
        let origin = client["origin"] as? String
        let events = (object["events"] as? [Any])?.compactMap { $0 as? String } ?? []
        return .hello(
            SocketHello(
                protocolVersion: version, apiVersion: object["apiVersion"] as? String, kind: kind,
                label: label, name: name, token: token, origin: kind == .extension ? origin : nil,
                browser: kind == .extension
                    ? (client["browser"] as? String).flatMap(API.BrowserId.init(rawValue:)) : nil,
                events: Set(events).intersection(SocketProtocol.clientEvents),
                library: object["library"] as? String))
    }
}

/// Encoding and decoding of `control` lines and transport-made error responses.
enum Control {
    /// Nil for a line nested past the contract's depth limit, which is never parsed.
    static func object(_ line: Data) -> [String: Any]? {
        guard JSONGuard.check(line, maxBytes: .max) == nil else { return nil }
        return (try? JSONSerialization.jsonObject(with: line, options: [.fragmentsAllowed]))
            as? [String: Any]
    }

    static func serialize(_ object: [String: Any]) -> Data {
        // Sorted keys make lines stable for tests; Foundation escapes control characters, so
        // no raw newline can appear.
        (try? JSONSerialization.data(
            withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
            ?? Data(#"{"control":"bye","reason":"internal"}"#.utf8)
    }

    static func refused(_ refusal: SocketRefusal) -> Data {
        var object: [String: Any] = [
            "control": "refused", "reason": refusal.reason, "message": refusal.message,
        ]
        if let supported = refusal.supported { object["supported"] = supported }
        if let why = refusal.why { object["why"] = why }
        return serialize(object)
    }

    static func bye(_ reason: String, message: String? = nil) -> Data {
        var object: [String: Any] = ["control": "bye", "reason": reason]
        if let message { object["message"] = message }
        return serialize(object)
    }

    static func welcome(
        session: String, client: SocketClientIdentity, library: SocketLibrary,
        maxFrameBytes: Int, maxInFlight: Int
    ) -> Data {
        var libraryObject: [String: Any] = ["id": library.id, "name": library.name]
        if client.kind == .agent || client.kind == .cli { libraryObject["root"] = library.root }
        let object: [String: Any] = [
            "control": "welcome", "protocol": SocketProtocol.version, "apiVersion": API.version,
            "session": session,
            "client": [
                "id": client.id, "label": client.label, "name": client.name,
                "kind": client.kind.rawValue, "scopes": client.scopes.map(\.rawValue),
            ],
            "state": client.state.rawValue,
            "batchId": client.batchID.map { $0 as Any } ?? NSNull(),
            "library": libraryObject,
            "limits": ["maxFrameBytes": maxFrameBytes, "maxInFlight": maxInFlight],
        ]
        return serialize(object)
    }

    /// A response envelope the transport writes itself (the core never saw the request).
    static func errorResponse(
        id: String?, code: API.ErrorCode, message: String, retryable: Bool? = nil,
        issues: [API.ValidationIssue]? = nil, reason: String? = nil
    ) -> Data {
        let error = API.ApiError(
            code: code, message: message, retryable: retryable, issues: issues,
            details: reason.map { ["reason": .string($0)] })
        let envelope = API.ResponseEnvelope<API.LibraryInfoParams>.error(
            API.ResponseError(id: id, error: error))
        return (try? APICoders.encoder().encode(envelope))
            ?? Data(
                #"{"status":"error","id":null,"error":{"code":"INTERNAL","message":"encoding failed"}}"#
                    .utf8)
    }

    /// The answer to a line that cannot be read as a JSON object.
    static func unreadable(id: String?) -> Data {
        errorResponse(
            id: id, code: .invalid, message: "the line cannot be read as a JSON object",
            issues: [API.ValidationIssue(path: "$", message: "expected an object")])
    }

    /// An integer JSON number (not a boolean, not a fraction).
    static func integer(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
            return nil
        }
        let double = number.doubleValue
        guard double == double.rounded(), abs(double) < 1e15 else { return nil }
        return Int(double)
    }
}

/// What the transport needs from a line after the handshake, read without building the rest
/// of the document.
struct LineHeader: Decodable {
    var isObject = true
    var control: String?
    /// The request id when it is a string of 1 to 64 characters (the envelope's rule; counted
    /// in code points, as Zod does).
    var id: String?

    private enum Key: String, CodingKey { case control, id }

    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: Key.self)
        control = try? container.decodeIfPresent(String.self, forKey: .control)
        let id = try? container.decodeIfPresent(String.self, forKey: .id)
        self.id = id.flatMap { (1...64).contains($0.unicodeScalars.count) ? $0 : nil }
    }

    private init() { isObject = false }

    static func read(_ line: Data) -> LineHeader {
        (try? JSONDecoder().decode(LineHeader.self, from: line)) ?? LineHeader()
    }
}
