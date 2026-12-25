import Darwin
import Foundation
import SquurlIPC
import SquurlModels

/// The one socket connection to the app, made on first use and again after a drop.
actor Relay {
    enum Link {
        case connected(SocketClient)
        /// No socket answered, or the app has no library open (`library_closed`), and why it has none.
        case closed(why: String?)
        /// The app is there and did not come to answer `hello`, as on a Mac with too much to do. A
        /// request is only sent after that answer, so none was.
        case silent
        case failed(SocketClientError)
    }

    /// How one relayed request ended.
    enum Answer {
        case response(Data)
        /// No answer within `requestTimeout`; the request was cancelled at the app.
        case timedOut
        case failed(SocketClientError)
    }

    private let config: HostConfig
    /// How long one request may go unanswered: the link's limit (`SocketCoreLink`, 120 s), since
    /// native-host.md names none. Counted from before the write, as the link counts it.
    let requestTimeout: Duration
    private var client: SocketClient?
    private var connecting: Task<Result<SocketClient, SocketClientError>, Never>?

    init(config: HostConfig, requestTimeout: Duration = .seconds(120)) {
        self.config = config
        self.requestTimeout = requestTimeout
    }

    /// The reply to a request that timed out: the link's INTERNAL `timeout`.
    static func timedOut(_ id: String) -> Data {
        Reply.error(id, .internal, "Squurl did not answer in time.", reason: "timeout")
    }

    /// Sends one request on `client` and waits at most `requestTimeout` for its answer. On time
    /// out the request is cancelled (the app gets `cancel`), so nothing is left waiting for it.
    nonisolated func send(_ envelope: Data, on client: SocketClient) async -> Answer {
        let limit = requestTimeout
        // The request answers its own cancellation, so the group never waits on a stuck child.
        let first = await withTaskGroup(of: Answer?.self) { group in
            group.addTask {
                do throws(SocketClientError) {
                    return .response(try await client.request(envelope))
                } catch {
                    return .failed(error)
                }
            }
            group.addTask {
                try? await Task.sleep(for: limit)
                return Task.isCancelled ? nil : .timedOut
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        return first ?? .failed(.cancelled)
    }

    /// The live connection, connecting once for any number of concurrent callers.
    func link(token: String) async -> Link {
        if let client { return .connected(client) }
        let task: Task<Result<SocketClient, SocketClientError>, Never>
        if let connecting {
            task = connecting
        } else {
            let hello = SocketHello(
                kind: .extension, label: "extension", name: "Browser extension", token: token,
                origin: config.origin, browser: config.browser)
            let (location, timeout) = (config.socket, config.handshakeTimeout)
            task = Task {
                do throws(SocketClientError) {
                    return .success(
                        try await SocketClient.connect(
                            location: location, hello: hello, timeout: timeout))
                } catch { return .failure(error) }
            }
            connecting = task
        }
        let result = await task.value
        if connecting == task { connecting = nil }
        switch result {
        case .success(let made):
            if client == nil {
                client = made
                // `notices` ends with the connection: forget it, so the next request reconnects.
                Task { [weak self] in
                    for await _ in made.notices {}
                    await self?.forget(made)
                }
            }
            return .connected(client!)
        case .failure(.appNotRunning): return .closed(why: nil)
        case .failure(.refused(let refusal)) where refusal.reason == "library_closed":
            return .closed(why: refusal.why)
        // What is left of this code: no answer in time, or a connection that ended before one.
        case .failure(let error) where error.code == .appNotRunning: return .silent
        case .failure(let error): return .failed(error)
        }
    }

    func forget(_ old: SocketClient) {
        if client === old { client = nil }
    }

    func close() {
        client?.close()
        client = nil
    }

    /// Whether any socket path accepts a connection, without a handshake: the status of a host
    /// with no token, which must not send a `hello` it cannot complete.
    nonisolated func socketAnswers() -> Bool {
        for path in config.socket.candidates {
            let fd = socket(AF_UNIX, SOCK_STREAM, 0)
            guard fd >= 0 else { continue }
            defer { Darwin.close(fd) }
            var address = sockaddr_un()
            address.sun_family = sa_family_t(AF_UNIX)
            let bytes = Array(path.utf8)
            guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else { continue }
            withUnsafeMutableBytes(of: &address.sun_path) { raw in
                raw.copyBytes(from: bytes)
            }
            let ok = withUnsafePointer(to: &address) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) == 0
                }
            }
            if ok { return true }
        }
        return false
    }
}
