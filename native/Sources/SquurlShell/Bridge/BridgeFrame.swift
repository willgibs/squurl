import Foundation

/// Answers a Core command: command name and JSON payload in, JSON reply out. The core plugs in
/// here; the shell never interprets the strings. Throw a `BridgeError` to reject with a code.
public typealias BridgeCommandHandler =
    @Sendable (_ command: String, _ payload: String) async throws -> String

/// One page-to-native request, as posted by `window.squurlBridge.request`.
public struct BridgeRequest: Equatable, Sendable {
    public static let protocolVersion = 1
    /// Payloads above this are refused before any work is done, except `core.request`.
    public static let maxPayloadBytes = 32 * 1024 * 1024

    public var command: String
    public var payload: String

    public init(command: String, payload: String) {
        self.command = command
        self.payload = payload
    }

    /// Decodes a `WKScriptMessage` body: `{v: 1, cmd: string, payload: string}`.
    public static func decode(_ body: Any) throws(BridgeError) -> BridgeRequest {
        guard let dict = body as? [String: Any] else {
            throw .badRequest("the message must be an object")
        }
        guard (dict["v"] as? Int) == protocolVersion else {
            throw .badRequest("unsupported bridge version")
        }
        guard let command = dict["cmd"] as? String, isValidName(command) else {
            throw .badRequest("cmd must be a dotted name such as items.query")
        }
        guard let payload = dict["payload"] as? String else {
            throw .badRequest("payload must be a JSON string")
        }
        // A Core request envelope goes to the session whatever its size: the session answers an
        // oversized one with INVALID and the envelope's id, exactly as over `squurl rpc`.
        guard command == CoreConnection.requestCommand || payload.utf8.count <= maxPayloadBytes
        else {
            throw .badRequest("payload is larger than \(maxPayloadBytes) bytes")
        }
        return BridgeRequest(command: command, payload: payload)
    }

    /// `noun.verb` names: lowercase first segment, then one or more dotted segments of letters
    /// and digits. Used for commands and event names alike.
    public static func isValidName(_ name: String) -> Bool {
        guard name.utf8.count <= 64 else { return false }
        let segments = name.split(separator: ".", omittingEmptySubsequences: false)
        guard segments.count >= 2 else { return false }
        for (index, segment) in segments.enumerated() {
            guard let first = segment.unicodeScalars.first else { return false }
            let firstOK = index == 0 ? ("a"..."z").contains(first) : first.properties.isAlphabetic
            guard firstOK, first.isASCII,
                segment.unicodeScalars.allSatisfy({
                    $0.isASCII && ($0.properties.isAlphabetic || ("0"..."9").contains($0))
                })
            else { return false }
        }
        return true
    }
}

/// A rejected request. Crosses the bridge as the JSON string `{"code":…,"message":…}`, which the
/// page script turns into a `SquurlBridgeError` with the same `code`.
public struct BridgeError: Error, Equatable, Codable, Sendable {
    public var code: String
    public var message: String

    public init(code: String, message: String) {
        self.code = code
        self.message = message
    }

    public static func badRequest(_ message: String) -> BridgeError {
        BridgeError(code: "bad_request", message: message)
    }
    public static func unknownCommand(_ command: String) -> BridgeError {
        BridgeError(code: "unknown_command", message: "no command named \(command)")
    }
    public static func unavailable(_ message: String) -> BridgeError {
        BridgeError(code: "unavailable", message: message)
    }
    public static func busy(_ message: String) -> BridgeError {
        BridgeError(code: "busy", message: message)
    }
    public static func failed(_ message: String) -> BridgeError {
        BridgeError(code: "failed", message: message)
    }
    public static let forbidden = BridgeError(
        code: "forbidden", message: "requests are only accepted from the interface’s main frame")

    /// Any error as a bridge error; non-bridge errors become `failed`.
    public static func from(_ error: any Error) -> BridgeError {
        (error as? BridgeError) ?? .failed(String(describing: error))
    }

    public var json: String {
        let data = (try? JSONEncoder().encode(self)) ?? Data()
        return String(decoding: data, as: UTF8.self)
    }
}

/// Native-to-page events waiting for the next frame. Delivered as one JSON string per frame: an
/// array of `[name, payload]` pairs, in the order they were emitted.
///
/// No frame comes while the window cannot be seen (ordered out, hidden, the displays asleep), so
/// events wait here. When more than `limit` wait, the core's events (`core.event`, `opened.event`) are no longer
/// kept: they are dropped, every later one too until the next batch, and that batch starts with
/// one `core.reconnected`, on which the page reads again everything it shows (BRIDGE.md). Other
/// events are kept in order; only if they alone pass the limit are the oldest of them dropped.
public struct BridgeEventQueue: Sendable {
    /// How many events may wait by default. A batch this size blocked the page for about 45 ms
    /// (measured 8 December 2026), so catching up never needs the reread on its own account.
    public static let maxPending = 10_000
    /// The bridge event that tells the page some of the core's events were not kept.
    public static let missedEvent = "core.reconnected"

    /// Lowered only by the smoke run, to reach the bound with a few real changes.
    public var limit: Int
    private(set) var pending: [[String]] = []
    /// Set once core events were dropped; cleared when the batch carrying the notice is drained.
    public private(set) var missed = false
    public private(set) var dropped = 0

    public init(limit: Int = Self.maxPending) {
        self.limit = max(1, limit)
    }

    public var isEmpty: Bool { pending.isEmpty && !missed }
    public var count: Int { pending.count }

    /// The events of a core, which the page can read again.
    private static func isOfCore(_ name: String) -> Bool {
        name == CoreConnection.eventName || name == CoreConnection.openedEventName
    }

    public mutating func append(_ name: String, payload: String) {
        if missed, Self.isOfCore(name) {
            dropped += 1
            return
        }
        pending.append([name, payload])
        guard pending.count > limit else { return }
        let before = pending.count
        pending.removeAll { Self.isOfCore($0[0]) }
        if pending.count < before { missed = true }
        if pending.count > limit { pending.removeFirst(pending.count - limit) }
        dropped += before - pending.count
    }

    /// Core events were lost before they reached this queue (an upstream stream dropped them):
    /// handled as an overflow here is, so the next batch starts with the one notice.
    public mutating func markMissed() {
        let before = pending.count
        pending.removeAll { Self.isOfCore($0[0]) }
        dropped += before - pending.count
        missed = true
    }

    /// The batch as a JSON string, emptying the queue; nil if there is nothing to send. After a
    /// loss the batch starts with the one notice.
    public mutating func drain() -> String? {
        guard !isEmpty else { return nil }
        let batch = (missed ? [[Self.missedEvent, "null"]] : []) + pending
        pending.removeAll(keepingCapacity: true)
        missed = false
        guard let data = try? JSONSerialization.data(withJSONObject: batch) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }
}
