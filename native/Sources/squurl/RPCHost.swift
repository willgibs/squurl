#if DEBUG
    import Foundation
    import SquurlCore
    import SquurlIngest
    import SquurlIPC
    import SquurlModels
    import SquurlStore
    import Synchronization

    /// `squurl rpc --stdio --library <dir>`: one process per library, sessions multiplexed over
    /// standard input and output. A development and test host (see `RPC`'s help). Framing, one
    /// UTF-8 line per message, a verb and a session tag (`[A-Za-z0-9_-]{1,64}`) first:
    ///
    ///     > open <session> {"name","kind","scopes","id"?,"allowedCommands"?,"fileRoots"?}
    ///     < opened <session> {"clientId": "cli_..."}   or   failed <session> <ApiError>
    ///     > req <session> <RequestEnvelope>
    ///     < res <session> <ResponseEnvelope>          (any order; match by envelope id)
    ///     < evt <session> <Event>
    ///     > idle <session>
    ///     < idle <session> {"idle": true}             once ingest has nothing queued or running
    ///                                                 (jobs from requests already answered)
    ///     > close <session>
    ///     < closed <session>
    ///
    /// The request and response envelopes pass through byte for byte. Closing stdin waits for
    /// requests in flight, closes the library and exits.
    enum RPCHost {
        static func run(
            library url: URL, fakeFetch: Bool = false, service folder: URL? = nil,
            extensionOrigin: String? = nil
        ) async -> Int32 {
            let store: LibraryStore
            do {
                if FileManager.default.fileExists(atPath: url.path) {
                    store = try LibraryStore.open(
                        at: url, options: LibraryStore.OpenOptions(dailySnapshot: false))
                } else {
                    let name = url.deletingPathExtension().lastPathComponent
                    store = try LibraryStore.create(at: url, name: name.isEmpty ? "Library" : name)
                }
            } catch {
                log("cannot open the library: \(error)")
                return 1
            }
            // A test host: conformance expects an add to be sized, so the header probe gets
            // minutes, not the app's 2 s, which a loaded machine can outlast.
            // --fake-fetch: url downloads go to the reserved-host fake, never the network.
            let fetcher = fakeFetch ? MediaFetcher(transport: FakeFetchTransport()) : MediaFetcher()
            let core = Core(
                store: store, ingest: IngestConfiguration(headerProbeLimit: .seconds(120)),
                fetcher: fetcher, log: log)
            do { try await core.start() } catch { log("ingest did not start: \(error)") }
            // --service: the app-level service on a real socket beside the stdio sessions.
            var serviceHost: ServiceHost?
            if let folder {
                do {
                    serviceHost = try ServiceHost(
                        folder: folder, core: core, extensionOrigin: extensionOrigin)
                } catch {
                    log("the service did not start: \(error)")
                    return 1
                }
            }
            let host = Host(core: core, service: serviceHost?.service)
            await withTaskGroup(of: Void.self) { group in
                // Split on LF alone, as the framing says: a JSON string may hold a raw NEL, LS
                // or PS. Read in chunks, never byte by byte, and never more than the request
                // limit (plus the verb and tag) of one line, so a huge line costs one pass.
                for await (piece, done) in Self.lines(STDIN_FILENO) {
                    switch piece {
                    case .line(let bytes): await host.handle(bytes, group: &group)
                    case .tooLong(let head, let bytes):
                        host.handleTooLong(head, bytes: bytes)
                    }
                    done()
                }
                // In-flight requests finish first; then event streams end.
                await host.drain()
                serviceHost?.stop()
                host.closeAll()
                await core.stop()
            }
            do { try store.close() } catch { log("closing the library failed: \(error)") }
            return 0
        }

        /// The longest line read whole: a request envelope at the limit with its verb and tag.
        static let maxLineBytes = API.Limits.maxRequestBytes + 256

        /// The lines of `fd`, read on a thread of their own. Each comes with a callback to call
        /// once it is handled; the reader waits for it, so at most a few lines are held at once.
        static func lines(_ fd: Int32) -> AsyncStream<(LineReader.Piece, @Sendable () -> Void)> {
            AsyncStream { continuation in
                Thread.detachNewThread {
                    let handled = DispatchSemaphore(value: 0)
                    let done: @Sendable () -> Void = { handled.signal() }
                    var reader = LineReader(maxLineBytes: maxLineBytes)
                    var buffer = [UInt8](repeating: 0, count: 1 << 20)
                    func hand(_ pieces: [LineReader.Piece]) {
                        for piece in pieces {
                            continuation.yield((piece, done))
                            handled.wait()
                        }
                    }
                    while true {
                        let n = buffer.withUnsafeMutableBytes {
                            Darwin.read(fd, $0.baseAddress, $0.count)
                        }
                        if n < 0, errno == EINTR { continue }
                        if n < 0 { log("reading stdin failed: errno \(errno)") }
                        guard n > 0 else { break }
                        hand(
                            buffer.withUnsafeBytes {
                                reader.feed(UnsafeRawBufferPointer(rebasing: $0[0..<n]))
                            })
                    }
                    hand(reader.finish().map { [$0] } ?? [])
                    continuation.finish()
                }
            }
        }

        static func log(_ message: String) {
            FileHandle.standardError.write(Data(("squurl rpc: " + message + "\n").utf8))
        }
    }

    /// The open sessions and the output stream.
    final class Host: Sendable {
        let core: Core
        private let sessions = Mutex<[String: Session]>([:])
        private let derivedIDs = Mutex<[String: ClientID]>([:])
        private let output = Mutex(FileHandle.standardOutput)
        private let inFlight = Mutex(0)

        /// With `--service`: answers the app session's `clients.*` and `inbox.*`.
        let service: ClientService?

        init(core: Core, service: ClientService?) {
            self.core = core
            self.service = service
        }

        struct OpenLine: Decodable {
            var name: String
            var kind: API.ClientKind
            var scopes: [API.Scope]
            var id: String?
            var allowedCommands: [String]?
            var fileRoots: [String]?
        }

        /// A line's verb, session tag and the rest (the payload); nil without a valid tag.
        static func split(_ line: [UInt8]) -> (verb: String, tag: String, body: Data)? {
            guard let first = line.firstIndex(of: 0x20) else { return nil }
            let afterTag = line[(first + 1)...].firstIndex(of: 0x20) ?? line.endIndex
            let tag = String(decoding: line[(first + 1)..<afterTag], as: UTF8.self)
            guard validTag(tag[...]) else { return nil }
            let body = afterTag < line.endIndex ? Data(line[(afterTag + 1)...]) : Data()
            return (String(decoding: line[..<first], as: UTF8.self), tag, body)
        }

        func handle(_ line: [UInt8], group: inout TaskGroup<Void>) async {
            guard let (verb, tag, body) = Self.split(line) else {
                if line.contains(where: { $0 != 0x20 && $0 != 0x09 }) {
                    RPCHost.log("ignored a line without a verb and session tag")
                }
                return
            }
            switch verb {
            case "open":
                await open(tag, body, group: &group)
            case "req":
                guard let session = sessions.withLock({ $0[tag] }) else {
                    write("res", tag, Self.noSession(body))
                    return
                }
                inFlight.withLock { $0 += 1 }
                let service = self.service
                group.addTask {
                    let response: Data
                    if let service, session.caller.kind == .app,
                        Self.isServiceCommand(body)
                    {
                        response = await service.handle(
                            body, caller: .app(id: session.caller.id, name: session.caller.name))
                    } else {
                        response = await session.handle(body)
                    }
                    self.write("res", tag, response)
                    self.inFlight.withLock { $0 -= 1 }
                }
            case "idle":
                // Lets a test wait for thumbnails and colours instead of racing the worker.
                group.addTask {
                    let idle = await self.core.waitUntilIngestIdle()
                    self.write("idle", tag, Data(#"{"idle":\#(idle)}"#.utf8))
                }
            case "close":
                sessions.withLock { $0.removeValue(forKey: tag) }?.close()
                write("closed", tag, nil)
            default:
                RPCHost.log("unknown verb \(verb)")
            }
        }

        /// A line over `RPCHost.maxLineBytes`, of which only `head` was kept: a request in it is
        /// over the limit, so it is answered as the core answers one (with the id, when it is in
        /// `head`) without being read whole.
        func handleTooLong(_ head: [UInt8], bytes: Int) {
            guard let (verb, tag, body) = Self.split(head) else {
                RPCHost.log("ignored a line of \(bytes) bytes without a verb and session tag")
                return
            }
            let envelopeBytes = bytes - verb.utf8.count - tag.utf8.count - 2
            switch verb {
            case "req":
                guard sessions.withLock({ $0[tag] }) != nil else {
                    write("res", tag, Self.noSession(body))
                    return
                }
                write(
                    "res", tag,
                    Session.tooLarge(bytes: envelopeBytes, id: JSONGuard.topLevelID(body)))
            case "open":
                let message =
                    "the open line is \(envelopeBytes) bytes; the limit is \(API.Limits.maxRequestBytes)"
                write(
                    "failed", tag,
                    try? APICoders.encoder().encode(API.ApiError(code: .invalid, message: message)))
            default:
                RPCHost.log("ignored a \(verb) line of \(bytes) bytes")
            }
        }

        private func open(_ tag: String, _ body: Data, group: inout TaskGroup<Void>) async {
            do {
                if let refusal = JSONGuard.check(body) {
                    throw HostError("the open line \(refusal)")
                }
                let line = try JSONDecoder().decode(OpenLine.self, from: body)
                let id: ClientID
                if let given = line.id {
                    guard let parsed = ClientID(given) else {
                        throw HostError("id is not a cli_ id")
                    }
                    id = parsed
                } else if line.kind == .app {
                    id = core.store.appClientID
                } else {
                    // Stable for this process: the same name and kind get the same id.
                    id = derivedIDs.withLock { ids in
                        let key = "\(line.kind.rawValue)/\(line.name)"
                        if let known = ids[key] { return known }
                        let fresh = ClientID.generate()
                        ids[key] = fresh
                        return fresh
                    }
                }
                let options = SessionOptions(
                    allowedCommands: line.allowedCommands.map(Set.init),
                    fileRoots: line.fileRoots?.map { URL(fileURLWithPath: $0) })
                let session = try await core.openSession(
                    id: id, name: line.name, kind: line.kind, scopes: line.scopes, options: options)
                sessions.withLock {
                    $0[tag]?.close()
                    $0[tag] = session
                }
                write("opened", tag, Data(#"{"clientId":"\#(id.rawValue)"}"#.utf8))
                group.addTask {
                    for await event in session.events { self.write("evt", tag, event) }
                }
            } catch {
                let message = String(describing: error).replacingOccurrences(of: "\"", with: "'")
                let failure = API.ApiError(code: .invalid, message: String(message.prefix(2000)))
                write("failed", tag, try? APICoders.encoder().encode(failure))
            }
        }

        /// Waits until no request is in flight.
        func drain() async {
            while inFlight.withLock({ $0 }) > 0 { try? await Task.sleep(for: .milliseconds(5)) }
        }

        func closeAll() {
            let all = sessions.withLock { sessions in
                defer { sessions.removeAll() }
                return Array(sessions.values)
            }
            for session in all { session.close() }
        }

        func write(_ verb: String, _ tag: String, _ payload: Data?) {
            var line = Data("\(verb) \(tag)".utf8)
            if let payload {
                line.append(0x20)
                line.append(payload)
            }
            line.append(0x0A)
            output.withLock { $0.write(line) }
        }

        /// Whether a request names a `layer: service` command (scanned only when its size and
        /// depth pass; the service checks both again).
        static func isServiceCommand(_ body: Data) -> Bool {
            struct Header: Decodable { var command: String? }
            guard JSONGuard.check(body) == nil,
                let command = try? JSONDecoder().decode(Header.self, from: body).command
            else { return false }
            return ClientService.commands.contains(command)
        }

        static func validTag(_ tag: Substring) -> Bool {
            (1...64).contains(tag.utf8.count)
                && tag.utf8.allSatisfy {
                    ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x41 && $0 <= 0x5A)
                        || ($0 >= 0x61 && $0 <= 0x7A) || $0 == 0x2D || $0 == 0x5F
                }
        }

        /// A response for a request to a session that is not open.
        static func noSession(_ body: Data) -> Data {
            // Scanned, not parsed: no session has checked this request's size or depth.
            let id = JSONGuard.topLevelID(body)
            let envelope = API.ResponseEnvelope<API.LibraryInfoParams>.error(
                API.ResponseError(
                    id: id,
                    error: API.ApiError(code: .invalid, message: "no session with that tag is open")
                ))
            return (try? APICoders.encoder().encode(envelope)) ?? Data()
        }
    }

    struct HostError: Error, CustomStringConvertible {
        let description: String
        init(_ description: String) { self.description = description }
    }
#endif
