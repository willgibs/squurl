import Foundation
import SquurlIPC
import SquurlModels
import Synchronization

/// The MCP server behind `squurl mcp`: JSON-RPC 2.0, one message per line, in both eras of
/// `docs/protocols/mcp.md`. A request whose `_meta` names a protocol version is served
/// statelessly (2026-07-28); `initialize` starts the legacy era (2025-11-25, 2025-06-18) for
/// requests without that `_meta`. The server never writes requests, never launches the app and
/// never acts on library text.
public final class MCPServer: Sendable {
    public static let modernVersion = "2026-07-28"
    public static let legacyVersions = ["2025-11-25", "2025-06-18"]
    public static var supportedVersions: [String] { [modernVersion] + legacyVersions }
    static let listTTL = 3_600_000

    let configuration: MCPConfiguration
    private let makeLink: LinkFactory
    private let output: @Sendable (Data) -> Void
    private let state: Mutex<State>
    private let writeLock = Mutex(())
    private let ids = RequestIDs()
    private let turns = Turns()
    private let seen = SeenPictures()

    private struct State {
        /// The negotiated legacy version, once `initialize` has been answered.
        var legacyVersion: String?
        /// The first client name seen (from `initialize` or a modern request's `clientInfo`).
        var clientName: String?
        var link: (any CoreLink)?
        var pairing = false
        var inFlight: [JSON: Task<Void, Never>] = [:]
        /// Cancelled or shut down: their responses are never written.
        var silenced: Set<JSON> = []
        var shuttingDown = false
        var budget: RequestBucket
    }

    /// `output` receives each outgoing message as one line, newline included; calls never
    /// overlap.
    public init(
        configuration: MCPConfiguration, link: @escaping LinkFactory,
        output: @escaping @Sendable (Data) -> Void
    ) {
        self.configuration = configuration
        self.makeLink = link
        self.output = output
        state = Mutex(
            State(
                budget: RequestBucket(
                    burst: configuration.toolCallBurst,
                    perSecond: configuration.toolCallsPerSecond)))
    }

    // MARK: Lines in, lines out

    /// Takes one line from the agent (without its newline). Requests run concurrently; their
    /// responses are written when ready. Only `initialize` is answered before this returns: the
    /// agent may have written its first call right behind it, and that call needs the version.
    public func receive(_ line: Data) {
        if line.allSatisfy({ $0 == 0x20 || $0 == 0x09 || $0 == 0x0D }) { return }
        guard let message = JSON.parse(line) else {
            return write(
                Self.error(id: idOfUnread(line), code: -32700, UnreadableLine.message(line)))
        }
        guard let object = message.object else {
            return write(
                Self.error(id: .null, code: -32600, "Invalid request: expected one JSON object"))
        }
        let id = object["id"]
        let validID: Bool =
            switch id {
            case .string?, .int?: true
            // Only integers the shim writes back digit for digit (1e20 would come back as
            // 100000000000000000000 or 1e+20, and the client would wait forever for its id).
            case .double(let value)? where value.rounded() == value && abs(value) < 9.0e15: true
            default: false
            }
        guard object["jsonrpc"]?.string == "2.0", let method = object["method"]?.string else {
            // A response from the client (we never send requests) needs nothing.
            if object["method"] == nil, object["result"] != nil || object["error"] != nil { return }
            return write(
                Self.error(
                    id: validID ? id! : .null, code: -32600,
                    "Invalid request: expected jsonrpc 2.0 and a method"))
        }
        if id == nil { return notification(method, object["params"]) }
        guard validID, let id else {
            return write(
                Self.error(id: .null, code: -32600, "Invalid request: id is a string or an integer")
            )
        }
        let request = Request(id: id, method: method, params: object["params"])
        if let params = Self.legacyInitialize(request),
            state.withLock({ !$0.shuttingDown && $0.inFlight[id] == nil })
        {
            return write(initialize(request, params))
        }
        let started: Bool = state.withLock { current in
            guard !current.shuttingDown, current.inFlight[id] == nil else { return false }
            let task = Task { [self] in
                let response = await respond(request)
                // Written before the request leaves the in-flight table, so "idle" means every
                // answer is out (a cancel that loses this race lets the answer through).
                if !state.withLock({ $0.silenced.contains(id) }) { write(response) }
                state.withLock { after in
                    after.inFlight[id] = nil
                    after.silenced.remove(id)
                }
            }
            current.inFlight[id] = task
            return true
        }
        if !started, !state.withLock({ $0.shuttingDown }) {
            write(Self.error(id: id, code: -32600, "Invalid request: that id is already in flight"))
        }
    }

    /// The id to answer a line under that cannot be read: a client gives a null id to no call, so
    /// the agent's call would wait on. Null when the scan is not certain of it, and when that request
    /// is still in flight: its client would take this error for its answer. (A request leaves the
    /// table only after its answer is written.)
    private func idOfUnread(_ line: Data) -> JSON {
        let id: JSON
        switch JSONGuard.topLevelMessageID(line) {
        case .text(let text)?: id = .string(text)
        case .integer(let number)?: id = .int(number)
        case nil: return .null
        }
        return state.withLock { $0.inFlight[id] == nil } ? id : .null
    }

    /// A line over the size limit was skipped: its id is unknown, so the error has `id: null`.
    public func receiveOversized() {
        write(
            Self.error(
                id: .null, code: -32600, "Invalid request: the message is too large",
                data: ["maxBytes": .int(configuration.maxLineBytes)]))
    }

    /// Stdin reached its end: lets requests in flight finish for up to `grace`, then cancels
    /// the rest (sending nothing more for them) and closes the link.
    public func finish(grace: Duration = .seconds(5)) async {
        state.withLock { $0.shuttingDown = true }
        let sleep = configuration.sleep
        await withTaskGroup(of: Bool.self) { group in
            group.addTask { [self] in
                await waitUntilIdle()
                return true
            }
            group.addTask {
                await sleep(grace)
                return false
            }
            if await group.next() == false { cancelInFlight() }
            group.cancelAll()
        }
        cancelInFlight()
        await waitUntilIdle()
        if let link = state.withLock({ $0.link }) { await link.close() }
    }

    private func cancelInFlight() {
        let left = state.withLock { state in
            state.silenced.formUnion(state.inFlight.keys)
            return Array(state.inFlight.values)
        }
        for task in left { task.cancel() }
    }

    /// How many requests are running now.
    var inFlightCount: Int { state.withLock { $0.inFlight.count } }

    /// Waits until no request is in flight.
    public func waitUntilIdle() async {
        while let task = state.withLock({ $0.inFlight.values.first }) {
            if Task.isCancelled { return }
            await task.value
        }
    }

    private func write(_ message: JSON) {
        var data = Data(message.serialized().utf8)
        data.append(0x0A)
        writeLock.withLock { _ in output(data) }
    }

    private func notification(_ method: String, _ params: JSON?) {
        guard method == "notifications/cancelled", let id = params?["requestId"] else { return }
        let task: Task<Void, Never>? = state.withLock { state in
            guard let task = state.inFlight[id] else { return nil }
            state.silenced.insert(id)
            return task
        }
        task?.cancel()
    }

    // MARK: Dispatch

    struct Request: Sendable {
        let id: JSON
        let method: String
        let params: JSON?
    }

    enum Era: Sendable, Equatable {
        case modern
        case legacy(String)

        var isModern: Bool { self == .modern }
    }

    func respond(_ request: Request) async -> JSON {
        let params = request.params ?? [:]
        guard params.object != nil else {
            return Self.error(id: request.id, code: -32602, "Invalid params: expected an object")
        }
        let meta = params["_meta"]
        if let version = meta?["io.modelcontextprotocol/protocolVersion"] {
            guard let version = version.string else {
                return Self.error(id: request.id, code: -32602, "Invalid params: protocolVersion")
            }
            guard version == Self.modernVersion else {
                return Self.error(
                    id: request.id, code: -32022, "Unsupported protocol version",
                    data: [
                        "supported": .array(Self.supportedVersions.map { .string($0) }),
                        "requested": .string(version),
                    ])
            }
            guard meta?["io.modelcontextprotocol/clientCapabilities"]?.object != nil else {
                return Self.error(
                    id: request.id, code: -32602,
                    "Invalid params: _meta needs io.modelcontextprotocol/clientCapabilities")
            }
            if let name = meta?["io.modelcontextprotocol/clientInfo"]?["name"]?.string {
                noteClientName(name)
            }
            return await dispatch(request, params, era: .modern)
        }
        if let version = state.withLock({ $0.legacyVersion }) {
            return await dispatch(request, params, era: .legacy(version))
        }
        if request.method == "ping" { return Self.result(id: request.id, [:]) }
        return Self.error(
            id: request.id, code: -32602,
            "Invalid params: send _meta with io.modelcontextprotocol/protocolVersion \(Self.modernVersion), or initialize first"
        )
    }

    /// The params of an `initialize` that starts the legacy era; nil for every other request.
    private static func legacyInitialize(_ request: Request) -> JSON? {
        let params = request.params ?? [:]
        guard request.method == "initialize", params.object != nil,
            params["_meta"]?["io.modelcontextprotocol/protocolVersion"] == nil
        else { return nil }
        return params
    }

    private func initialize(_ request: Request, _ params: JSON) -> JSON {
        guard let requested = params["protocolVersion"]?.string else {
            return Self.error(id: request.id, code: -32602, "Invalid params: protocolVersion")
        }
        let version = Self.legacyVersions.contains(requested) ? requested : Self.legacyVersions[0]
        let first: Bool = state.withLock { state in
            guard state.legacyVersion == nil else { return false }
            state.legacyVersion = version
            return true
        }
        guard first else {
            return Self.error(id: request.id, code: -32600, "Invalid request: already initialized")
        }
        if let name = params["clientInfo"]?["name"]?.string { noteClientName(name) }
        return Self.result(
            id: request.id,
            [
                "protocolVersion": .string(version), "capabilities": Catalog.capabilities,
                "serverInfo": serverInfo, "instructions": .string(Catalog.instructions),
            ])
    }

    private var serverInfo: JSON {
        ["name": .string(Catalog.serverName), "version": .string(configuration.serverVersion)]
    }

    private func dispatch(_ request: Request, _ params: JSON, era: Era) async -> JSON {
        let id = request.id
        func ok(_ result: JSON, cache: (ttl: Int, scope: String)? = nil) -> JSON {
            guard era.isModern, var members = result.object else {
                return Self.result(id: id, result)
            }
            members["resultType"] = "complete"
            members["_meta"] = ["io.modelcontextprotocol/serverInfo": serverInfo]
            if let cache {
                members["ttlMs"] = .int(cache.ttl)
                members["cacheScope"] = .string(cache.scope)
            }
            return Self.result(id: id, .object(members))
        }
        let list = (ttl: Self.listTTL, scope: "public")
        switch request.method {
        case "server/discover" where era.isModern:
            return ok(
                [
                    "supportedVersions": .array(Self.supportedVersions.map { .string($0) }),
                    "capabilities": Catalog.capabilities,
                    "instructions": .string(Catalog.instructions),
                ], cache: list)
        case "ping" where !era.isModern:
            return Self.result(id: id, [:])
        case "initialize":
            return Self.error(id: id, code: -32600, "Invalid request: already initialized")
        case "tools/list":
            return ok(["tools": .array(Catalog.tools.map(\.listing))], cache: list)
        case "tools/call":
            guard let name = params["name"]?.string else {
                return Self.error(id: id, code: -32602, "Invalid params: name")
            }
            guard let tool = Catalog.toolsByName[name] else {
                return Self.error(id: id, code: -32602, "Unknown tool")
            }
            let arguments = params["arguments"] ?? [:]
            guard arguments.object != nil else {
                return Self.error(id: id, code: -32602, "Invalid params: arguments is an object")
            }
            return ok(await call(tool, arguments))
        case "resources/list":
            return ok(["resources": .array(Catalog.resources)], cache: list)
        case "resources/templates/list":
            return ok(["resourceTemplates": .array(Catalog.resourceTemplates)], cache: list)
        case "resources/read":
            guard let uri = params["uri"]?.string else {
                return Self.error(id: id, code: -32602, "Invalid params: uri")
            }
            switch await readResource(uri) {
            case .success(let contents):
                return ok(["contents": .array(contents)], cache: (ttl: 0, scope: "private"))
            case .failure(let failure):
                return failure.response(id: id, uri: uri, modern: era.isModern)
            }
        case "prompts/list":
            return ok(
                [
                    "prompts": .array(
                        Catalog.promptOrder.compactMap { Catalog.prompts[$0]?.listing })
                ],
                cache: list)
        case "prompts/get":
            return prompt(id, params, ok: { ok($0) })
        default:
            return Self.error(id: id, code: -32601, "Method not found")
        }
    }

    private func prompt(_ id: JSON, _ params: JSON, ok: (JSON) -> JSON) -> JSON {
        guard let name = params["name"]?.string, let prompt = Catalog.prompts[name] else {
            return Self.error(id: id, code: -32602, "Unknown prompt")
        }
        var arguments: [String: String] = [:]
        for (key, value) in params["arguments"]?.object ?? [:] {
            guard let text = value.string else {
                return Self.error(id: id, code: -32602, "Invalid params: arguments are strings")
            }
            arguments[key] = text
        }
        if let problem = prompt.check(arguments) {
            return Self.error(id: id, code: -32602, "Invalid params: \(problem)")
        }
        return ok([
            "description": prompt.listing["description"] ?? "",
            "messages": [
                [
                    "role": "user",
                    "content": ["type": "text", "text": .string(prompt.text(arguments))],
                ]
            ],
        ])
    }

    // MARK: Tools

    func call(_ tool: Tool, _ arguments: JSON) async -> JSON {
        let now = configuration.now()
        if let wait = state.withLock({ $0.budget.take(at: now) }) {
            return Self.render(error: .rateLimited(retryAfter: wait))
        }
        let issues = SchemaValidator.issues(arguments, against: tool.inputSchema)
        guard issues.isEmpty else { return Self.render(error: .invalid(issues: issues)) }
        do {
            let context = try await connect(scope: tool.scope)
            let output = try await tool.run(context, Arguments(json: arguments))
            return Self.render(output)
        } catch let error as ToolError {
            return Self.render(error: error)
        } catch {
            configuration.log("\(tool.name) failed: \(type(of: error))")
            return Self.render(
                error: ToolError(
                    sentence: ToolError.Sentence.internalError, code: "INTERNAL",
                    message: "The shim could not finish the call."))
        }
    }

    /// A connected session with `scope`, or the error that says what the user can do. Paused is
    /// not checked here: the service is the only authority on it and refuses each call itself,
    /// so a copy of the state that is a moment old can never refuse a resumed agent.
    func connect(scope: API.Scope) async throws -> Context {
        guard let link = link() else { throw ToolError.noIdentity }
        var state = await link.connect()
        if case .unpaired(canRequest: true) = state {
            let mine = self.state.withLock { state in
                defer { state.pairing = true }
                return !state.pairing
            }
            guard mine else { throw ToolError.pairingPending }
            state = await link.requestPairing(
                scopes: [.read, .add, .organize, .canvas], timeout: configuration.pairingTimeout)
            self.state.withLock { $0.pairing = false }
            if case .unpaired = state { throw ToolError.pairingPending }
            if case .refused(reason: "pairing_timeout", _) = state {
                throw ToolError.pairingPending
            }
        }
        switch state {
        case .appNotRunning:
            throw ToolError.appNotRunning
        case .busy: throw ToolError.busy
        case .unpaired:
            throw ToolError.refused(
                reason: "not_paired", message: "This agent is not paired with Squurl.")
        case .refused(let reason, let message):
            throw ToolError.refused(reason: reason, message: message)
        case .noLibrary(let why, let message):
            throw ToolError.noLibrary(why, message: message)
        case .connected(var session):
            if !session.scopes.contains(scope) {
                // The person may have allowed it this moment: an agent that hears "not allowed" right
                // after that gives up, and they think that Squurl is broken.
                session.scopes = await link.scopesNow()
                guard session.scopes.contains(scope) else {
                    throw ToolError.scopeDenied(scope.rawValue)
                }
            }
            return Context(
                link: link, session: session, configuration: configuration, ids: ids, turns: turns,
                seen: seen)
        }
    }

    /// The link, made once the shim knows its label; nil when it cannot know it.
    private func link() -> (any CoreLink)? {
        state.withLock { state in
            if let link = state.link { return link }
            let label = configuration.label ?? state.clientName.flatMap(Self.slug)
            guard let label else { return nil }
            let link = makeLink(ClientIdentity(label: label, name: state.clientName ?? label))
            state.link = link
            return link
        }
    }

    private func noteClientName(_ name: String) {
        let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        guard !trimmed.isEmpty else { return }
        state.withLock { state in if state.clientName == nil { state.clientName = trimmed } }
    }

    // MARK: Results

    static func dataBlock(_ value: JSON) -> String {
        "<squurl-data>" + value.serialized(forData: true) + "</squurl-data>"
    }

    static func render(_ output: ToolOutput) -> JSON {
        var content: [JSON] = [
            ["type": "text", "text": .string(output.summary)],
            ["type": "text", "text": .string(dataBlock(output.structured))],
        ]
        for image in output.images {
            content.append([
                "type": "image", "data": .string(image.base64), "mimeType": .string(image.mimeType),
            ])
        }
        return [
            "content": .array(content), "structuredContent": output.structured.asSeen,
            "isError": false,
        ]
    }

    static func render(error: ToolError) -> JSON {
        [
            "content": [
                ["type": "text", "text": .string(error.sentence)],
                ["type": "text", "text": .string(dataBlock(error.structured))],
            ],
            "structuredContent": error.structured.asSeen, "isError": true,
        ]
    }

    static func result(id: JSON, _ result: JSON) -> JSON {
        ["jsonrpc": "2.0", "id": id, "result": result]
    }

    static func error(id: JSON, code: Int, _ message: String, data: JSON? = nil) -> JSON {
        var error: [String: JSON] = ["code": .int(code), "message": .string(message)]
        if let data { error["data"] = data }
        return ["jsonrpc": "2.0", "id": id, "error": .object(error)]
    }

    // MARK: Labels

    /// `^[a-z][a-z0-9-]{0,31}$`, the credential file's name.
    public static func isValidLabel(_ label: String) -> Bool {
        guard let first = label.unicodeScalars.first, ("a"..."z").contains(first),
            label.unicodeScalars.count <= 32
        else { return false }
        return label.unicodeScalars.allSatisfy {
            ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-"
        }
    }

    /// A label from a client name: `"Claude Code"` is `claude-code`. Nil when nothing usable
    /// is left.
    static func slug(_ name: String) -> String? {
        var out = ""
        for scalar in name.lowercased().unicodeScalars {
            if ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) {
                out.unicodeScalars.append(scalar)
            } else if !out.isEmpty, !out.hasSuffix("-") {
                out += "-"
            }
        }
        while let first = out.first, !("a"..."z").contains(first) { out.removeFirst() }
        out = String(out.prefix(32))
        while out.hasSuffix("-") { out.removeLast() }
        return isValidLabel(out) ? out : nil
    }
}
