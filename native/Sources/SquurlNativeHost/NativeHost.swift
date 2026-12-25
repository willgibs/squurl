import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool
import Synchronization

/// Answers each message from the extension with exactly one reply (native-host.md): relays Core
/// API envelopes to the app's socket, or queues captures in the Inbox spool when it is closed.
final class NativeHost: Sendable {
    let config: HostConfig
    let relay: Relay
    /// Show in Squurl and Open Squurl (`show`, `open`).
    let app: AppLink

    /// The oldest extension this host serves (native-host.md, "Versions"). A request from an
    /// older one is refused INVALID `extension_too_old`; one that names no version is served.
    static let lowestExtensionVersion = "0.0.0"

    /// `lowestExtensionVersion`, or another floor a test names.
    let oldestServed: String

    init(
        config: HostConfig, requestTimeout: Duration = .seconds(120),
        oldestServed: String = NativeHost.lowestExtensionVersion, app: AppLink = .standard()
    ) {
        self.config = config
        self.oldestServed = oldestServed
        self.app = app
        relay = Relay(config: config, requestTimeout: requestTimeout)
    }

    /// The ids of the messages taken and not yet answered, each with how many messages carry it.
    private let unanswered = Mutex<[String: Int]>([:])

    /// A message's place among the unanswered ones, from `take` to `finish`.
    struct Turn {
        /// Its id, as the parser reads it or, for a message it refuses, as the scan does.
        fileprivate let id: String?
        /// A message before it has the same id and no answer yet.
        fileprivate let isShared: Bool
    }

    /// Notes a message, in the order they arrive, before anything answers it.
    func take(_ message: Data) -> Turn {
        struct Header: Decodable { var id: String? }
        let read =
            JSONGuard.check(message) == nil
            ? (try? JSONDecoder().decode(Header.self, from: message))?.id : nil
        guard let id = read ?? JSONGuard.topLevelID(message) else {
            return Turn(id: nil, isShared: false)
        }
        return unanswered.withLock { ids in
            defer { ids[id, default: 0] += 1 }
            return Turn(id: id, isShared: ids[id] != nil)
        }
    }

    /// The message's answer has been written.
    func finish(_ turn: Turn) {
        guard let id = turn.id else { return }
        unanswered.withLock { ids in
            let left = (ids[id] ?? 0) - 1
            ids[id] = left > 0 ? left : nil
        }
    }

    /// `take`, the reply, and `finish`, for a caller that has one message at a time.
    func handle(_ message: Data) async -> Data {
        let turn = take(message)
        defer { finish(turn) }
        return await handle(message, turn)
    }

    /// The reply to one message, already within what Chrome accepts.
    func handle(_ message: Data, _ turn: Turn) async -> Data {
        /// The id to refuse a message under that is not read: one the scan is certain of, and never
        /// that of a message still waiting, whose caller would take the refusal for its answer.
        func idOfUnread() -> String? { turn.isShared ? nil : JSONGuard.topLevelID(message) }
        // Size and nesting are counted on the bytes before any parser sees them.
        if let refusal = JSONGuard.check(message) {
            let id = idOfUnread()
            return Reply.capped(
                Reply.error(id, .invalid, "The message \(refusal).", reason: refusal.reason), id: id
            )
        }
        guard let object = (try? JSONSerialization.jsonObject(with: message)) as? [String: Any]
        else {
            return Reply.error(
                idOfUnread(), .invalid, "The message cannot be read as a JSON object.")
        }
        if let host = object["host"] {
            switch host as? String {
            case "status": return Reply.capped(await status(), id: nil)
            case "show": return Reply.answer("show", ok: show(object["item"]))
            case "open": return Reply.answer("open", ok: open())
            default: return Reply.error(nil, .invalid, "Unknown host message.")
            }
        }
        guard let id = object["id"] as? String, (1...64).contains(id.unicodeScalars.count) else {
            return Reply.error(nil, .invalid, "A request needs a string id of 1 to 64 characters.")
        }
        guard let command = object["command"] as? String else {
            return Reply.error(id, .invalid, "A request needs a command.")
        }
        if Self.isTooOld(object["extensionVersion"], lowest: oldestServed) {
            return Reply.error(
                id, .invalid, Reply.extensionTooOldMessage, reason: "extension_too_old")
        }
        return Reply.capped(await request(message, id: id, command: command), id: id)
    }

    /// Whether `version` is a version below `lowestExtensionVersion`. Anything that is not
    /// three dot-separated numbers is no version at all, and is served as today.
    static func isTooOld(_ version: Any?, lowest: String) -> Bool {
        func parts(_ text: String) -> [Int]? {
            let parts = text.split(separator: ".", omittingEmptySubsequences: false)
            guard parts.count == 3, text.utf8.count <= 32 else { return nil }
            let numbers = parts.compactMap { $0.allSatisfy(\.isASCII) ? Int($0) : nil }
            return numbers.count == 3 && numbers.allSatisfy { $0 >= 0 } ? numbers : nil
        }
        guard let text = version as? String, let found = parts(text), let floor = parts(lowest)
        else { return false }
        return found.lexicographicallyPrecedes(floor)
    }

    private func request(_ envelope: Data, id: String, command: String) async -> Data {
        guard let token = config.token() else {
            return Reply.error(id, .accessDenied, Reply.notPairedMessage, reason: "not_paired")
        }
        switch await relay.link(token: token) {
        case .connected(let client):
            switch await relay.send(envelope, on: client) {
            case .response(let response):
                // The library went while this was connected, and nothing of the request was done: the
                // capture is kept like one that comes after that.
                if let why = Reply.missingLibrary(response), SpoolCommand(rawValue: command) != nil
                {
                    return spool(envelope, id: id, command: command, why: why)
                }
                return response
            case .timedOut: return Relay.timedOut(id)
            case .failed(let error):
                await relay.forget(client)
                return Self.reply(id, error)
            }
        case .closed(let why):
            guard SpoolCommand(rawValue: command) != nil else {
                return Reply.error(id, .appNotRunning, Reply.closedMessage, retryable: true)
            }
            return spool(envelope, id: id, command: command, why: why)
        case .silent:
            // Kept as for an app that is closed: the app takes it from there once it has time.
            guard SpoolCommand(rawValue: command) != nil else { return Reply.busy(id) }
            return spool(envelope, id: id, command: command, isOpen: true)
        case .failed(let error):
            return Self.reply(id, error)
        }
    }

    /// Writes the capture to the spool; `queued` means it is on disk. `why`: the app is there and has no
    /// library open. `isOpen`: the app is there, only too busy to answer.
    private func spool(
        _ envelope: Data, id: String, command: String, why: String? = nil, isOpen: Bool = false
    ) -> Data {
        struct Envelope: Decodable { var params: API.JSONValue? }
        // Nesting is already bounded at the contract's 64, so this decode cannot run deep.
        guard let decoded = try? JSONDecoder().decode(Envelope.self, from: envelope) else {
            return Reply.error(id, .invalid, "The request is not a valid envelope.")
        }
        do throws(SpoolWriteError) {
            let draft = try SpoolDraft(
                request: command, params: decoded.params ?? .object([:]), browser: config.browser)
            return Reply.queued(id, entry: try config.spool.write(draft), why: why)
        } catch {
            switch error {
            case .full where isOpen, .unwritable where isOpen: return Reply.busy(id)
            case .full, .unwritable:
                return Reply.error(
                    id, .appNotRunning, Reply.spoolMessage, reason: error.reason, retryable: true)
            case .invalid(let why):
                return Reply.error(id, .invalid, "The request cannot be queued: \(why).")
            case .fileInput(let index):
                return Reply.error(
                    id, .scopeDenied,
                    "inputs[\(index)]: the browser extension cannot add by file path; send the bytes as a data input",
                    reason: "file_input")
            }
        }
    }

    /// A socket failure as the response to one request (native-host.md, "Errors in transit").
    static func reply(_ id: String, _ error: SocketClientError) -> Data {
        switch error {
        case .refused(let refusal) where refusal.reason == "revoked":
            return Reply.error(id, .accessDenied, Reply.notPairedMessage, reason: "revoked")
        case .closed(reason: "revoked"?, _):
            return Reply.error(id, .accessDenied, Reply.notPairedMessage, reason: "revoked")
        case .refused(let refusal)
        where ["client_mismatch", "origin_not_allowed", "unpaired", "not_paired"].contains(
            refusal.reason):
            return Reply.error(id, .accessDenied, Reply.notPairedMessage, reason: "not_paired")
        case .unpaired:
            return Reply.error(id, .accessDenied, Reply.notPairedMessage, reason: "not_paired")
        case .invalidRequest(let why):
            return Reply.error(id, .invalid, why)
        default:
            // A drop mid-request (`bye`, or none) is not re-sent: the request may have run.
            return Reply.error(
                id, error.code, error.code == .appNotRunning ? Reply.closedMessage : "\(error)",
                reason: error.reason, retryable: error.retryable)
        }
    }

    func status() async -> Data {
        let spooled = (try? config.spool.waitingCount()) ?? 0
        guard let token = config.token() else {
            return Reply.status(
                running: relay.socketAnswers(), paired: false, library: nil, spooled: spooled)
        }
        switch await relay.link(token: token) {
        case .connected(let client):
            let library = client.welcome.library
            return Reply.status(
                running: true, paired: true, library: (library.id, library.name), spooled: spooled)
        case .closed(let why):
            return Reply.status(
                running: false, paired: true, library: nil, spooled: spooled, why: why)
        case .silent:
            return Reply.status(running: true, paired: true, library: nil, spooled: spooled)
        case .failed(let error):
            // The app answered but refused this client: running, and not usable as paired.
            let paired = !(error.code == .accessDenied)
            return Reply.status(running: true, paired: paired, library: nil, spooled: spooled)
        }
    }

    /// Show in Squurl: asks the running app to come forward with the item shown. Never starts
    /// the app: false when the id is not an item id or the app does not answer on its socket.
    func show(_ item: Any?) -> Bool {
        guard let item = item as? String, AppLink.isItemID(item), relay.socketAnswers() else {
            return false
        }
        app.post(
            AppLink.showWindowName(bundleID: app.bundleID), AppLink.canonical(config.supportFolder),
            item)
        return true
    }

    /// Open Squurl, sent only on the person's click: starts the app bundle this host lives in, in
    /// front. A host outside an app bundle opens nothing.
    func open() -> Bool {
        guard let bundle = app.bundle else { return false }
        return app.launch(bundle)
    }

    func close() async { await relay.close() }
}
