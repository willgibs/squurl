import Foundation
import SquurlModels

/// The host's own messages to the extension (native-host.md, "Messages").
enum Reply {
    static let notPairedMessage = "Turn on the browser extension in Squurl Settings."
    static let closedMessage = "Open Squurl to continue."
    static let extensionTooOldMessage = "Update the Squurl extension to keep saving."
    static let spoolMessage =
        "Squurl is closed and its Inbox cannot take more right now. Open Squurl to continue."

    /// A Core API error envelope. `id` nil is written as `null`.
    static func error(
        _ id: String?, _ code: API.ErrorCode, _ message: String, reason: String? = nil,
        retryable: Bool = false
    ) -> Data {
        var error: [String: Any] = ["code": code.rawValue, "message": message]
        if retryable { error["retryable"] = true }
        if let reason { error["details"] = ["reason": reason] }
        return encode(["status": "error", "id": id ?? NSNull(), "error": error])
    }

    /// `why`: the app is open and its library is not (`disk_away`, `not_there`, `moving`).
    static func queued(_ id: String, entry: String, why: String? = nil) -> Data {
        var reply = ["host": "queued", "id": id, "entry": entry]
        if let why { reply["why"] = why }
        return encode(reply)
    }

    static func status(
        running: Bool, paired: Bool, library: (id: String, name: String)?, spooled: Int,
        why: String? = nil
    ) -> Data {
        var reply: [String: Any] = [
            "host": "status", "app": running ? "running" : "closed", "paired": paired,
            "spooled": spooled, "appVersion": AppVersion.current,
        ]
        if let why { reply["why"] = why }
        if let library { reply["library"] = ["id": library.id, "name": library.name] }
        return encode(reply)
    }

    /// The answer to `show` or `open`: `{"host":"show","ok":true}`.
    static func answer(_ host: String, ok: Bool) -> Data {
        encode(["host": host, "ok": ok])
    }

    /// `body`, or the stand-in when it is over what Chrome accepts.
    static func capped(_ body: Data, id: String?) -> Data {
        guard body.count > Framing.maxOutboundBytes else { return body }
        return error(
            id, .internal, "The answer is too large for the browser.",
            reason: "too_large_for_browser")
    }

    private static func encode(_ object: [String: Any]) -> Data {
        // Only strings, numbers, booleans and null go in, so this cannot fail.
        (try? JSONSerialization.data(
            withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data()
    }
}
