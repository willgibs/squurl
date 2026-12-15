import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// A clock the test moves by hand; nothing waits on wall time.
final class TestClock: Sendable {
    private let date = Mutex(Date(timeIntervalSince1970: 1_800_000_000))
    var now: Date { date.withLock { $0 } }
    func advance(_ seconds: TimeInterval) { date.withLock { $0 += seconds } }
}

/// Collects what the service tells the host.
final class Recorder: Sendable {
    /// Every line the service wrote to the log.
    let logged = Mutex([String]())
    private let state = Mutex<
        (
            changes: [ServiceChange], directives: [SessionDirective],
            presence: [API.ClientPresenceEvent], pairing: [API.Event]
        )
    >(([], [], [], []))
    var changes: [ServiceChange] { state.withLock { $0.changes } }
    var directives: [SessionDirective] { state.withLock { $0.directives } }
    var presence: [API.ClientPresenceEvent] { state.withLock { $0.presence } }
    var pairing: [API.Event] { state.withLock { $0.pairing } }

    var hooks: ServiceHooks {
        ServiceHooks(
            changed: { c in self.state.withLock { $0.changes.append(c) } },
            directive: { d in self.state.withLock { $0.directives.append(d) } },
            presence: { p in self.state.withLock { $0.presence.append(p) } },
            pairing: { e in self.state.withLock { $0.pairing.append(e) } })
    }
}

/// A temporary support folder, removed when the test's fixture is released.
final class Fixture {
    let root: URL
    let folder: URL
    let clock = TestClock()
    let recorder = Recorder()
    let origins: Set<String>
    var limits = PairingLimits()
    var fault: FaultHook?
    var helperPath: String? = "/Applications/Squurl.app/Contents/Helpers/squurl"
    /// What `app.info` and `library.storage` describe; set them, then `relaunch()`.
    var appBundle: URL?
    var library: URL?
    var home: URL?
    var walk: (@Sendable (URL) -> Int?)?
    /// Where screenshots are saved; nil is the Desktop. Never the Mac's own setting.
    var screenshots: String?
    private(set) var service: ClientService!
    let app = ClientIdentity.app(id: ClientID.generate())

    init(origins: Set<String> = ["chrome-extension://abcdefghijklmnopabcdefghijklmnop/"]) {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("squurl-service-\(UUID().uuidString)")
        folder = root.appendingPathComponent("Squurl")
        self.origins = origins
        service = makeService()
    }

    deinit { try? FileManager.default.removeItem(at: root) }

    /// A new service over the same folder, as after a relaunch.
    @discardableResult
    func relaunch(fault: FaultHook? = nil) -> ClientService {
        self.fault = fault
        service = makeService()
        return service
    }

    private func makeService() -> ClientService {
        let clock = self.clock
        let origins = self.origins
        var config = ClientService.Configuration(
            folder: folder, now: { clock.now }, limits: limits, extensionOrigins: { origins })
        config.fault = fault
        config.helperPath = helperPath
        config.appBundle = appBundle
        config.library = library
        if let home { config.home = home }
        if let walk { config.walk = walk }
        let screenshots = self.screenshots
        config.screenshots = { screenshots }
        config.log = { [recorder] line in recorder.logged.withLock { $0.append(line) } }
        let service = ClientService(config)
        service.setHooks(recorder.hooks)
        return service
    }

    var registryPath: String { folder.appendingPathComponent("clients.json").path }
    func tokenPath(_ label: String) -> String {
        folder.appendingPathComponent("credentials/\(label).token").path
    }

    /// The token text in a client's credential file, or nil.
    func token(_ label: String) -> String? {
        guard let data = FileManager.default.contents(atPath: tokenPath(label)),
            let text = String(data: data, encoding: .utf8)
        else { return nil }
        return text.hasSuffix("\n") ? String(text.dropLast()) : text
    }

    // MARK: Requests

    /// Sends a service request as `caller` (the app by default) and returns the response.
    func call(
        _ command: String, _ params: [String: Any] = [:], as caller: ClientIdentity? = nil,
        id: String = "r-1"
    ) async -> Response {
        let envelope: [String: Any] = ["v": 1, "id": id, "command": command, "params": params]
        let data = try! JSONSerialization.data(withJSONObject: envelope)
        return Response(await service.handle(data, caller: caller ?? app))
    }

    /// Creates a client from Settings and returns its record.
    @discardableResult
    func create(
        _ label: String, kind: String = "agent", name: String? = nil,
        scopes: [String] = ["read", "add", "organize"], setup: String = "manual"
    ) async throws -> [String: Any] {
        let r = await call(
            "clients.create",
            ["kind": kind, "label": label, "name": name ?? label, "scopes": scopes, "setup": setup])
        return try #require(r.result?["client"] as? [String: Any], "\(r.json)")
    }

    func setAccess(_ params: [String: Any]) async {
        let r = await call("clients.setAccess", params)
        #expect(r.ok, "\(r.json)")
    }

    func hello(_ label: String, kind: String = "agent", token: String? = nil, origin: String? = nil)
        -> ClientAuthentication
    {
        service.authenticate(
            ClientHello(kind: kind, label: label, name: label, token: token, origin: origin))
    }

    /// The identity of a paired client, as the transport would get it from `welcome`.
    func identity(_ label: String, kind: String = "agent", origin: String? = nil) throws
        -> ClientIdentity
    {
        let handshake = hello(label, kind: kind, token: token(label), origin: origin)
        guard case .welcome(let identity) = handshake else {
            Issue.record("expected welcome, got \(handshake)")
            throw CancellationError()
        }
        return identity
    }

    func pair(
        _ label: String, kind: String = "agent", scopes: [String] = ["read", "add", "organize"]
    )
        -> Result<PairingTicket, Refusal>
    {
        service.requestPairing(
            hello: ClientHello(kind: kind, label: label, name: label),
            claim: PairingClaim(kind: kind, label: label, name: label, scopes: scopes),
            executablePath: "/usr/local/bin/\(label)")
    }
}

/// A decoded response envelope.
struct Response {
    let json: [String: Any]
    init(_ data: Data) {
        json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        // Every response must also decode as the contract's envelope.
        #expect(
            (try? APICoders.decoder().decode(
                API.ResponseEnvelope<API.JSONValue>.self, from: data)) != nil,
            "not an envelope: \(String(decoding: data, as: UTF8.self))")
    }
    var ok: Bool { json["status"] as? String == "ok" }
    var result: [String: Any]? { json["result"] as? [String: Any] }
    var error: [String: Any]? { json["error"] as? [String: Any] }
    var code: String? { error?["code"] as? String }
    var reason: String? { (error?["details"] as? [String: Any])?["reason"] as? String }
    var id: Any? { json["id"] }
}

func mode(_ path: String) -> mode_t? {
    var st = stat()
    guard lstat(path, &st) == 0 else { return nil }
    return st.st_mode & 0o7777
}

func exists(_ path: String) -> Bool {
    var st = stat()
    return lstat(path, &st) == 0
}
