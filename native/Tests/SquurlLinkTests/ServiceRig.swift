import Foundation
import Synchronization
import Testing

/// Whether the `squurl` built beside these tests can be pointed at a temporary socket. Only a
/// debug build reads `SQUURL_SOCKET`; a release build ignores it and connects to the standard
/// location, which is the person's own Squurl. Every suite that starts the built tool and lets
/// it connect is disabled in a release build, and `ServiceRig` refuses to start there as well.
enum BuiltTool {
    static var honoursSocketOverride: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }
    static let releaseReason: Comment =
        "a release squurl ignores SQUURL_SOCKET and would reach the person's own Squurl"
}

/// The debug service host (`squurl rpc --stdio --library <dir> --service <support>`) in a fresh
/// temporary folder, with an `app` session open: it stands in for the app, and its session
/// answers pairing as the app's interface would. Every process the rig starts gets
/// `SQUURL_SOCKET=<support>/run/core.sock` and nothing else to connect to.
final class ServiceRig: Sendable {
    struct Refused: Error, CustomStringConvertible {
        let description: String
    }

    let base: String
    let socket: String
    let environment: [String: String]
    let executable: String
    let host: LineProcess
    private let nextID = Mutex(1)

    /// `prepare` gets the support folder before the service starts.
    init(prepare: (String) throws -> Void = { _ in }) async throws {
        guard BuiltTool.honoursSocketOverride else {
            throw Refused(description: "\(BuiltTool.releaseReason)")
        }
        executable = try #require(MCPCommandTests.executable, "squurl beside the tests")
        // mkdtemp: a new folder, mode 0700, never shared with a parallel run. Short, because a
        // socket path has a 104-byte limit.
        var template = Array("/private/tmp/sqr-XXXXXX".utf8CString)
        guard let made = template.withUnsafeMutableBufferPointer({ mkdtemp($0.baseAddress) })
        else { throw Refused(description: "mkdtemp failed: errno \(errno)") }
        let base = String(cString: made)
        self.base = base
        socket = base + "/support/run/core.sock"
        var environment = ProcessInfo.processInfo.environment
        environment["SQUURL_SOCKET"] = socket
        environment.removeValue(forKey: "SQUURL_CLIENT")
        // A developer's exported support folder must not send the tool anywhere else either.
        environment.removeValue(forKey: "SQUURL_SUPPORT")
        self.environment = environment
        do {
            try #require(socket.utf8.count < 104, "\(socket)")
            try prepare(base + "/support")
            host = try LineProcess(
                executable,
                ["rpc", "--stdio", "--library", base + "/lib", "--service", base + "/support"],
                environment: environment)
        } catch {
            try? FileManager.default.removeItem(atPath: base)
            throw error
        }
        do {
            host.send(
                #"open app {"name":"Squurl","kind":"app","scopes":["read","add","organize","canvas","settings","destroy"]}"#
            )
            // The service listens before the host reads its first line. A release binary
            // refuses `rpc` and exits, so this is also the runtime proof of a debug build.
            _ = try await host.line { $0.hasPrefix("opened app ") }
            let type = try FileManager.default.attributesOfItem(atPath: socket)[.type]
            try #require(type as? FileAttributeType == .typeSocket, "no socket at \(socket)")
        } catch {
            stop()
            throw error
        }
    }

    /// Starts the built tool with the rig's environment and nothing else; refuses to start it
    /// unless that environment points at the rig's own socket.
    func launch(_ arguments: [String], in folder: String? = nil) throws -> LineProcess {
        guard environment["SQUURL_SOCKET"] == socket, socket.hasPrefix(base + "/"),
            environment["SQUURL_SUPPORT"] == nil,
            BuiltTool.honoursSocketOverride
        else { throw Refused(description: "the tool would not be confined to \(base)") }
        return try LineProcess(executable, arguments, environment: environment, folder: folder)
    }

    /// Runs the tool to its end with stdin closed: its exit code and both streams.
    func run(_ arguments: [String], in folder: String? = nil) async throws -> (
        code: Int32, out: String, err: String
    ) {
        let process = try launch(arguments, in: folder ?? base)
        defer { process.stop() }
        let code = await process.finish()
        return (code, String(decoding: process.stdout, as: UTF8.self), process.stderr)
    }

    /// A command from the app session; its result, or a failed check with the error.
    @discardableResult
    func app(_ command: String, _ params: [String: Any] = [:]) async throws -> [String: Any] {
        let id = nextID.withLock { id in
            defer { id += 1 }
            return "r\(id)"
        }
        let envelope: [String: Any] = ["v": 1, "id": id, "command": command, "params": params]
        let data = try JSONSerialization.data(withJSONObject: envelope, options: [.sortedKeys])
        host.send("req app " + String(decoding: data, as: UTF8.self))
        let line = try await host.line {
            $0.hasPrefix("res app ") && jsonObject(String($0.dropFirst(8)))?["id"] as? String == id
        }
        let answer = try #require(jsonObject(String(line.dropFirst(8))))
        return try #require(answer["result"] as? [String: Any], "\(command): \(line)")
    }

    /// Waits until everything added has its previews: an agent is given those that are ready.
    func previewsReady() async throws {
        host.send("idle app")
        _ = try await host.line(within: .seconds(300)) { $0.hasPrefix("idle app") }
    }

    func turnAgentsOn() async throws {
        let access = try await app("clients.setAccess", ["agentAccess": true])
        #expect(access["agentAccess"] as? Bool == true)
    }

    /// Starts `call`, waits for the new pairing request it raises for `label`, checks its `kind`,
    /// allows it with `scopes` (nil: as asked), and returns the call's answer and the client.
    func pair<T: Sendable>(
        label: String, kind: String, scopes: [String]?,
        _ call: @escaping @Sendable () async throws -> T
    ) async throws -> (T, [String: Any]) {
        let earlier = Set(
            host.lines.compactMap { Self.pairingRequest($0, label: label)?["requestId"] as? String }
        )
        let pending = Task { try await call() }
        defer { pending.cancel() }
        let event = try await host.line {
            guard let id = Self.pairingRequest($0, label: label)?["requestId"] as? String
            else { return false }
            return !earlier.contains(id)
        }
        let request = try #require(Self.pairingRequest(event, label: label))
        #expect(request["kind"] as? String == kind)
        var answer: [String: Any] = ["requestId": request["requestId"] as Any, "allow": true]
        if let scopes { answer["scopes"] = scopes }
        let allowed = try await app("clients.answerPairing", answer)
        let client = try #require(allowed["client"] as? [String: Any])
        return (try await pending.value, client)
    }

    /// Runs `call`, declining any pairing request for `label` that arrives while it runs (a
    /// request already seen does not count); whether one did.
    func declining<T: Sendable>(
        label: String, _ call: @escaping @Sendable () async throws -> T
    ) async throws -> (T, Bool) {
        let earlier = Set(
            host.lines.compactMap { Self.pairingRequest($0, label: label)?["requestId"] as? String }
        )
        return try await withThrowingTaskGroup(of: T?.self) { group in
            group.addTask { try await call() }
            group.addTask {
                let line = try await self.host.line {
                    guard let id = Self.pairingRequest($0, label: label)?["requestId"] as? String
                    else { return false }
                    return !earlier.contains(id)
                }
                let id = Self.pairingRequest(line, label: label)?["requestId"] as? String ?? ""
                try await self.app("clients.answerPairing", ["requestId": id, "allow": false])
                return nil
            }
            var prompted = false
            while let next = try await group.next() {
                guard let result = next else {
                    prompted = true
                    continue
                }
                group.cancelAll()
                return (result, prompted)
            }
            throw LineProcess.TimedOut(description: "the call did not answer")
        }
    }

    /// The request in a `client.pairingRequested` event line for `label`.
    static func pairingRequest(_ line: String, label: String) -> [String: Any]? {
        guard line.hasPrefix("evt app "),
            let event = jsonObject(String(line.dropFirst(8))),
            event["event"] as? String == "client.pairingRequested",
            let request = event["request"] as? [String: Any], request["label"] as? String == label
        else { return nil }
        return request
    }

    /// Ends the host and removes the folder; safe to call twice.
    func stop() {
        host.stop()
        try? FileManager.default.removeItem(atPath: base)
    }
}
