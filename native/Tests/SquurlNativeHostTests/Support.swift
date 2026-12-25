import Darwin
import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool
import Synchronization

@testable import SquurlNativeHost

/// A host over a fresh temporary support folder (short, so socket paths fit).
struct Place {
    let base: String
    var support: String { base + "/S" }
    var inbox: String { support + "/Inbox" }
    var location: SocketLocation { SocketLocation(supportFolder: support, fallbackFolder: nil) }
    static let origin = "chrome-extension://kgeiakilgojlhohfecjofdodmhpgbmaf/"

    init() {
        base = "/private/tmp/sqh-" + String(UInt32.random(in: 0...UInt32.max), radix: 36)
        mkdir(base, 0o700)
        mkdir(support, 0o700)
    }

    func host(
        limits: Spool.Limits = Spool.Limits(), browser: API.BrowserId? = nil,
        oldestServed: String = NativeHost.lowestExtensionVersion
    ) -> NativeHost {
        NativeHost(
            config: HostConfig(
                origin: Self.origin, browser: browser, socket: location,
                spool: Spool(root: URL(fileURLWithPath: inbox, isDirectory: true), limits: limits),
                handshakeTimeout: .seconds(20)), oldestServed: oldestServed)
    }

    func writeToken(_ token: String = "sqt_extension") {
        mkdir(support + "/credentials", 0o700)
        FileManager.default.createFile(
            atPath: support + "/credentials/extension.token", contents: Data((token + "\n").utf8),
            attributes: [.posixPermissions: 0o600])
    }

    /// Entries waiting in `new/`, each as its file names.
    func entries() -> [String: [String]] {
        let fm = FileManager.default
        let new = inbox + "/new"
        var out: [String: [String]] = [:]
        for id in (try? fm.contentsOfDirectory(atPath: new)) ?? [] {
            out[id] = ((try? fm.contentsOfDirectory(atPath: new + "/" + id)) ?? []).sorted()
        }
        return out
    }

    /// Writes `credentials/extension-origins.json` as the app would.
    func writeOrigins(_ text: String) {
        mkdir(support + "/credentials", 0o700)
        FileManager.default.createFile(
            atPath: support + "/credentials/extension-origins.json", contents: Data(text.utf8),
            attributes: [.posixPermissions: 0o600])
    }

    func remove() { try? FileManager.default.removeItem(atPath: base) }
}

func json(_ data: Data) -> [String: Any] {
    ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any]) ?? [:]
}

func bytes(_ object: [String: Any]) -> Data {
    try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
}

func add(_ id: String, _ inputs: [[String: Any]]) -> Data {
    bytes(["v": 1, "id": id, "command": "items.add", "params": ["inputs": inputs]])
}

/// The error code and `details.reason` of a reply.
func failure(_ reply: Data) -> (code: String?, reason: String?, id: Any?) {
    let object = json(reply)
    let error = object["error"] as? [String: Any]
    return (
        error?["code"] as? String, (error?["details"] as? [String: Any])?["reason"] as? String,
        object["id"]
    )
}

/// An app stand-in: answers every request with an `added` outcome, after checking the client.
final class EchoSession: SocketSession {
    let events: AsyncStream<Data>
    private let sink: AsyncStream<Data>.Continuation
    let seen = Mutex<[String]>([])
    /// Set to hold every answer, as an app that hangs or dies mid-request would.
    let stall = Mutex(false)
    /// Set to refuse every request for want of a library, with this reason; "" gives none, as a
    /// library that is busy.
    let locked = Mutex<String?>(nil)
    /// Ids of requests the app was told to cancel (`cancel` cancels the request's task).
    let cancelled = Mutex<[String]>([])

    init() { (events, sink) = AsyncStream.makeStream(of: Data.self) }

    func handle(_ request: Data) async -> Data {
        let object = json(request)
        let id = object["id"] as? String ?? ""
        seen.withLock { $0.append(object["command"] as? String ?? "") }
        var noted = false
        while stall.withLock({ $0 }) {
            if Task.isCancelled, !noted {
                noted = true
                cancelled.withLock { $0.append(id) }
            }
            // Cancelled, the sleep returns at once; wait anyway so the answer comes late.
            usleep(20_000)
            await Task.yield()
        }
        if let reason = locked.withLock({ $0 }) {
            var error: [String: Any] = [
                "code": "LIBRARY_LOCKED", "message": "No.", "retryable": true,
            ]
            if !reason.isEmpty { error["details"] = ["reason": reason] }
            return bytes(["status": "error", "id": id, "error": error])
        }
        return bytes([
            "status": "ok", "id": id,
            "result": ["outcomes": [["status": "added", "index": 0, "id": "itm_1"]]],
        ])
    }

    func close() { sink.finish() }
}

/// Accepts the extension with the right token and origin; refusals are picked by `refuse`.
final class App: SocketAuthenticator, SocketSessionProvider {
    let refuse = Mutex<String?>(nil)
    /// Set to leave every `hello` unanswered, as an app does that the Mac gives no time.
    let silent = Mutex(false)
    let session = EchoSession()
    let hellos = Mutex<[SocketHello]>([])

    func authenticate(_ hello: SocketHello, peer: SocketPeer, handshake: SocketHandshake) async
        -> SocketAuthentication
    {
        hellos.withLock { $0.append(hello) }
        while silent.withLock({ $0 }) { try? await Task.sleep(for: .milliseconds(20)) }
        if let reason = refuse.withLock({ $0 }), reason != "library_closed" {
            return .refused(SocketRefusal(reason: reason, message: "No."))
        }
        guard hello.kind == .extension, hello.token == "sqt_extension", hello.origin == Place.origin
        else { return .refused(SocketRefusal(reason: "client_mismatch", message: "Who?")) }
        return .client(
            SocketClientIdentity(
                id: "cli_ext", label: hello.label, name: hello.name, kind: .extension,
                scopes: [.read, .add]))
    }

    func openSession(for client: SocketClientIdentity, hello: SocketHello, peer: SocketPeer) async
        -> SocketSessionOpening
    {
        if refuse.withLock({ $0 }) == "library_closed" {
            return .refused(SocketRefusal(reason: "library_closed", message: "No library."))
        }
        return .opened(session, library: SocketLibrary(id: "lib_main", name: "Main", root: "/r"))
    }
}

/// A running app on `place`.
struct Running {
    let app = App()
    let lock: InstanceLock
    let server: SocketServer

    init(_ place: Place) throws {
        lock = try InstanceLock.acquire(place.location)
        server = try SocketServer.start(
            location: place.location, lock: lock, authenticator: app, sessions: app)
    }

    func stop() { server.stop() }
}
