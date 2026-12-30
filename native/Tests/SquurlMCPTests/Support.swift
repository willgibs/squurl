import CoreGraphics
import Foundation
import ImageIO
import SquurlCore
import SquurlIngest
import SquurlModels
import SquurlStore
import Synchronization
import Testing

@testable import SquurlMCP

// MARK: A server under test

/// A server whose output is collected; requests are sent one line at a time.
final class Harness: Sendable {
    let server: MCPServer
    private let box = Lines()

    final class Lines: Sendable {
        let value = Mutex<[String]>([])
    }

    init(
        label: String? = "test-agent", link: @escaping LinkFactory,
        configure: (inout MCPConfiguration) -> Void = { _ in }
    ) {
        var configuration = MCPConfiguration(
            label: label, serverVersion: "1.2.3", sleep: { _ in await Task.yield() })
        configure(&configuration)
        let box = self.box
        server = MCPServer(configuration: configuration, link: link) { data in
            let text = String(decoding: data, as: UTF8.self)
            box.value.withLock { $0.append(text) }
        }
    }

    /// Every line written so far, in order.
    var output: [String] { box.value.withLock { $0 } }

    func take() -> [String] {
        box.value.withLock { lines in
            defer { lines = [] }
            return lines
        }
    }

    /// Sends one line and waits for every request in flight to finish; returns what was written.
    @discardableResult
    func send(_ line: String) async -> [JSON] {
        server.receive(Data(line.utf8))
        if !(await idle(within: Self.patience)) {
            Issue.record("the server did not answer within \(Self.patience): \(line.prefix(120))")
        }
        return take().map { JSON.parse($0) ?? ["unparsable": .string($0)] }
    }

    /// Only a hang takes this long: drawing eight pictures once took 45 s on a very busy Mac.
    static let patience: Duration = .seconds(180)

    /// Waits for every request in flight to finish, at most `deadline`, so a hang fails the test
    /// instead of blocking the run. False when requests are still running.
    func idle(within deadline: Duration) async -> Bool {
        let clock = ContinuousClock()
        let end = clock.now.advanced(by: deadline)
        while server.inFlightCount > 0 {
            if clock.now >= end { return false }
            try? await Task.sleep(for: .milliseconds(2))
        }
        return true
    }

    /// One request; returns its single response.
    func request(_ method: String, _ params: JSON = [:], id: Int = 1, modern: Bool = true)
        async -> JSON
    {
        var params = params
        if modern {
            params = params.setting(
                "_meta",
                [
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": [:],
                ])
        }
        let message: JSON = [
            "jsonrpc": "2.0", "id": .int(id), "method": .string(method), "params": params,
        ]
        let out = await send(message.serialized())
        return out.count == 1 ? out[0] : ["unexpected": .array(out)]
    }

    /// A tool call's result object.
    func call(_ tool: String, _ arguments: JSON = [:], modern: Bool = true) async -> ToolResult {
        let response = await request(
            "tools/call", ["name": .string(tool), "arguments": arguments], modern: modern)
        let json = response["result"] ?? ["missing": response]
        // Whatever the outcome, structuredContent must conform to the declared outputSchema.
        let schema = Catalog.toolsByName[tool].map { Schema.output($0.outputSchema) } ?? [:]
        let structured = json["structuredContent"] ?? .null
        var issues = SchemaValidator.issues(structured, against: schema)
        let required = schema["anyOf"]?.array?.compactMap { $0["required"]?.array } ?? []
        if json["structuredContent"] != nil,
            !required.contains(where: { $0.allSatisfy { structured[$0.string ?? ""] != nil } })
        {
            issues.append(ValidationIssue(path: "$", message: "matches neither required set"))
        }
        return ToolResult(json: json, schemaIssues: json["structuredContent"] == nil ? [] : issues)
    }
}

struct ToolResult {
    let json: JSON
    var schemaIssues: [ValidationIssue] = []

    var isError: Bool { json["isError"]?.bool ?? false }
    var structured: JSON { json["structuredContent"] ?? .null }
    var summary: String { json["content"]?.array?.first?["text"]?.string ?? "" }
    var dataBlock: String { json["content"]?.array?.dropFirst().first?["text"]?.string ?? "" }
    var images: [JSON] { (json["content"]?.array ?? []).filter { $0["type"]?.string == "image" } }
    var errorCode: String? { structured["error"]?["code"]?.string }

    /// The data block parsed back, after checking its frame.
    var parsedDataBlock: JSON? {
        let text = dataBlock
        guard text.hasPrefix("<squurl-data>"), text.hasSuffix("</squurl-data>") else { return nil }
        return JSON.parse(String(text.dropFirst(13).dropLast(14)))
    }
}

// MARK: A fake link

/// A link whose state and answers the test sets, recording every command sent.
final class FakeLink: CoreLink {
    struct Sent: Sendable {
        let command: String
        let params: JSON
    }

    let stateValue: Mutex<LinkState>
    let afterPairing: Mutex<LinkState?>
    let answer: @Sendable (String, JSON) async -> JSON
    let sent = Mutex<[Sent]>([])
    let pairings = Mutex(0)
    let cancelled = Mutex<[String]>([])
    let closed = Mutex(false)
    /// The level as the service has it, where the session's copy is older.
    let scopesAtService = Mutex<[API.Scope]?>(nil)

    /// `answer` returns a result object, or `["$error": ApiError]` for an error envelope.
    init(
        state: LinkState = .connected(FakeLink.session()), afterPairing: LinkState? = nil,
        answer: @escaping @Sendable (String, JSON) async -> JSON = { _, _ in [:] }
    ) {
        stateValue = Mutex(state)
        self.afterPairing = Mutex(afterPairing)
        self.answer = answer
    }

    static func session(
        scopes: [API.Scope] = [.read, .add, .organize], paused: Bool = false,
        root: String = "/nonexistent"
    ) -> LinkSession {
        LinkSession(
            clientID: ClientID(unchecked: "cli_01JD3S00000000000000000000"),
            clientName: "Test Agent",
            scopes: scopes, libraryID: LibraryID(unchecked: "lib_01JD3R00000000000000000000"),
            libraryName: "Main", libraryRoot: root, paused: paused)
    }

    var commands: [String] { sent.withLock { $0.map(\.command) } }

    func connect() async -> LinkState { stateValue.withLock { $0 } }

    func scopesNow() async -> [API.Scope] {
        if let now = scopesAtService.withLock({ $0 }) { return now }
        guard case .connected(let session) = await connect() else { return [] }
        return session.scopes
    }

    func requestPairing(scopes: [API.Scope], timeout: Duration) async -> LinkState {
        pairings.withLock { $0 += 1 }
        let next = afterPairing.withLock { $0 } ?? .unpaired(canRequest: true)
        stateValue.withLock { $0 = next }
        return next
    }

    func send(_ envelope: Data) async -> Data {
        let request = JSON.parse(envelope) ?? [:]
        let command = request["command"]?.string ?? ""
        let params = request["params"] ?? [:]
        sent.withLock { $0.append(Sent(command: command, params: params)) }
        let reply = await answer(command, params)
        let id = request["id"] ?? .null
        if let error = reply["$error"] {
            return (["status": "error", "id": id, "error": error] as JSON).data
        }
        return (["status": "ok", "id": id, "result": reply] as JSON).data
    }

    func cancel(id: String) async { cancelled.withLock { $0.append(id) } }

    func events() -> AsyncStream<Data> { AsyncStream { $0.finish() } }

    func close() async { closed.withLock { $0 = true } }
}

// MARK: A link over a real core

/// A temporary folder removed when the value is released.
final class TempDir: Sendable {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory
            .appending(path: "squurl-mcp-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

/// The app-level service's part, played in process: one core session of kind `agent`, the
/// client's batch (minted at its first write, rotated after ten minutes without one, on an
/// injectable clock) and the pause switch.
final class CoreLinkAdapter: CoreLink {
    let core: Core
    let session: Session
    let root: String
    let clientID: ClientID
    let scopes: [API.Scope]
    let now: Mutex<Date>
    let paused = Mutex(false)
    private let batch = Mutex<(id: BatchID?, lastWrite: Date?)>((nil, nil))

    init(
        core: Core, scopes: [API.Scope] = [.read, .add, .organize], clientID: ClientID? = nil,
        now: Date = Date()
    ) async throws {
        self.core = core
        self.clientID = clientID ?? .generate()
        self.scopes = scopes
        session = try await core.openSession(
            id: self.clientID, name: "Test Agent", kind: .agent, scopes: scopes)
        root = PlainFile.realPath(core.store.package.root.path) ?? core.store.package.root.path
        self.now = Mutex(now)
    }

    func advance(_ seconds: TimeInterval) { now.withLock { $0 += seconds } }

    func connect() async -> LinkState {
        .connected(
            LinkSession(
                clientID: clientID, clientName: "Test Agent", scopes: scopes,
                libraryID: core.store.manifest.id, libraryName: core.store.manifest.name,
                libraryRoot: root, batchID: batch.withLock { $0.id }, paused: paused.withLock { $0 }
            ))
    }

    func requestPairing(scopes: [API.Scope], timeout: Duration) async -> LinkState {
        await connect()
    }

    func send(_ envelope: Data) async -> Data {
        guard var request = JSON.parse(envelope) else { return await session.handle(envelope) }
        if paused.withLock({ $0 }) {
            let error: JSON = [
                "code": "ACCESS_DENIED", "message": "paused", "retryable": true,
                "details": ["reason": "paused"],
            ]
            return (["status": "error", "id": request["id"] ?? .null, "error": error] as JSON).data
        }
        if let name = request["command"]?.string, API.Commands.info(named: name)?.mutates == true {
            let at = now.withLock { $0 }
            let id: BatchID = batch.withLock { batch in
                if batch.id == nil || at.timeIntervalSince(batch.lastWrite ?? at) > 600 {
                    batch.id = .generate(at: at)
                }
                batch.lastWrite = at
                return batch.id!
            }
            request = request.setting("batchId", .string(id.rawValue))
        }
        return await session.handle(request.data)
    }

    func cancel(id: String) async {}

    func events() -> AsyncStream<Data> { session.events }

    func close() async { session.close() }
}

/// A core over a fresh temporary library.
struct CoreFixture {
    let dir: TempDir
    let core: Core

    init() throws {
        dir = try TempDir()
        let store = try LibraryStore.create(
            at: dir.url.appending(path: "Test.squurllibrary"), name: "Test")
        core = Core(
            store: store,
            ingest: IngestConfiguration(
                concurrency: 2, retryDelays: [0.05], errorWait: .milliseconds(50),
                reconcileInterval: .milliseconds(200), pauseReason: { nil }))
    }

    /// A server over this core, as an agent with `scopes`.
    func harness(scopes: [API.Scope] = [.read, .add, .organize]) async throws -> (
        Harness, CoreLinkAdapter
    ) {
        let adapter = try await CoreLinkAdapter(core: core, scopes: scopes)
        return (Harness(link: { _ in adapter }), adapter)
    }
}

/// A JSON `\uXXXX` escape as text (built, so no tool or editor turns it into the character).
func esc(_ hex: String) -> String { "\\" + "u" + hex }

/// An opaque image encoded as PNG or JPEG (`type` is a UTI such as `public.png`).
func makeImage(width: Int = 64, height: Int = 48, type: String = "public.png") -> Data {
    let space = CGColorSpaceCreateDeviceRGB()
    let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(CGColor(red: 0.8, green: 0.2, blue: 0.1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let image = context.makeImage()!
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, type as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    return data as Data
}

/// A square of noise, which no JPEG makes small.
func noise(_ side: Int) -> Data {
    var random = SystemRandomNumberGenerator()
    var bytes = [UInt8](repeating: 255, count: side * side * 4)
    for at in stride(from: 0, to: bytes.count, by: 8) {
        withUnsafeBytes(of: random.next()) { value in
            for i in 0..<8 where i % 4 != 3 { bytes[at + i] = value[i] }
        }
    }
    let provider = CGDataProvider(data: Data(bytes) as CFData)!
    let image = CGImage(
        width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    return data as Data
}
