import Foundation
import SquurlIPC
import SquurlModels
import SquurlSpool

/// The smoke check's service half, run by the app itself on its temporary support folder and
/// library: a socket client pairs (approved through the service as the page would), adds a file,
/// and an Inbox entry written as the native host writes one is imported. The `squurl` helper has
/// no `status` or `add` yet, so the socket is driven here with `SocketClient`, the link's own
/// transport.
@MainActor public enum ServiceSmoke {
    /// The pairing wait plus the import wait, each at its limit.
    nonisolated public static let worstCaseSeconds = pairSeconds + importSeconds + 10
    nonisolated static let pairSeconds = 30
    nonisolated static let importSeconds = 60

    public typealias Check = (name: String, ok: Bool, detail: String)

    public static func run(_ app: AppService, setStep: (String) -> Void) async -> [Check] {
        var checks: [Check] = []
        func check(_ name: String, _ ok: Bool, _ detail: String) {
            checks.append((name, ok, detail))
        }
        let support = app.paths.supportFolder
        func exists(_ relative: String) -> Bool {
            FileManager.default.fileExists(
                atPath: support.appending(path: relative).path(percentEncoded: false))
        }

        // The development extension is on in the smoke run: its client, token, list, manifest.
        check("extension token written", exists("credentials/extension.token"), "credentials/")
        let listed = BrowserExtension.readList(app.paths.originsFile)
        check(
            "development origin listed",
            listed == [BrowserExtension.origin(BrowserExtension.developmentID)]
                && app.browser.origins() == listed, listed.sorted().joined(separator: ", "))
        let manifestURL = app.paths.browserRoot.appending(
            path: "Google/Chrome/NativeMessagingHosts/\(BrowserExtension.manifestName)")
        let manifest =
            (try? Data(contentsOf: manifestURL)).flatMap {
                try? JSONSerialization.jsonObject(with: $0) as? [String: Any]
            } ?? [:]
        check(
            "Chrome manifest written",
            manifest["path"] as? String == app.paths.nativeHost.path(percentEncoded: false)
                && manifest["allowed_origins"] as? [String] == listed.sorted(),
            manifest.isEmpty ? "missing" : "path and origins match")

        // Pairing: the client waits inside the handshake while the app approves.
        setStep("pairing a socket client")
        let hello = SocketHello(kind: .cli, label: "smoke-cli", name: "Smoke")
        let pair = Data(
            #"{"control":"pair","kind":"cli","label":"smoke-cli","name":"Smoke","scopes":["read","add"]}"#
                .utf8)
        let location = app.paths.socket
        let connecting = Task { () async -> Result<SocketClient, SocketClientError> in
            do throws(SocketClientError) {
                return .success(
                    try await SocketClient.connect(
                        location: location, hello: hello, timeout: .seconds(10), pair: pair,
                        pairingTimeout: .seconds(pairSeconds)))
            } catch { return .failure(error) }
        }
        var requestId: String?
        let deadline = ContinuousClock.now + .seconds(pairSeconds)
        while requestId == nil, ContinuousClock.now < deadline {
            let list = await app.appCall("clients.list", [:])
            requestId =
                (list?["pending"] as? [[String: Any]])?.first {
                    $0["label"] as? String == "smoke-cli"
                }?["requestId"] as? String
            if requestId == nil { try? await Task.sleep(for: .milliseconds(100)) }
        }
        check("pairing request pending", requestId != nil, requestId ?? "none arrived")
        if let requestId {
            let answer = await app.appCall(
                "clients.answerPairing", ["requestId": requestId, "allow": true])
            check("pairing approved", answer != nil, answer == nil ? "refused" : "allowed")
        }
        let client: SocketClient
        switch await connecting.value {
        case .success(let connected):
            client = connected
            check(
                "socket answers hello", connected.welcome.client.label == "smoke-cli",
                "welcome as \(connected.welcome.client.kind.rawValue)")
        case .failure(let error):
            check("socket answers hello", false, "\(error)")
            return checks
        }
        defer { client.close() }
        check("credential written", exists("credentials/smoke-cli.token"), "credentials/")

        // An add through the socket shows up in the library.
        setStep("adding through the socket")
        let fixtures: ShellSmoke.Fixtures
        do { fixtures = try ShellSmoke.makeFixtures() } catch {
            check("fixtures written", false, "\(error)")
            return checks
        }
        defer { try? FileManager.default.removeItem(at: fixtures.folder) }
        let added = await call(
            client, "items.add",
            ["inputs": [["kind": "file", "path": fixtures.image.path(percentEncoded: false)]]])
        let outcome = (added?["outcomes"] as? [[String: Any]])?.first
        let itemId = outcome?["itemId"] as? String
        let got = await call(client, "items.get", ["ids": [itemId ?? ""]])
        check(
            "add through the socket", outcome?["status"] as? String == "added" && got != nil,
            "\(outcome?["status"] ?? "no outcome"), items.get \(got == nil ? "failed" : "ok")")
        let before = await call(client, "items.query", [:])?["total"] as? Int ?? -1

        // An entry spooled the way the native host spools one is imported.
        setStep("waiting for the Inbox import")
        let svg = (try? Data(contentsOf: fixtures.svg)) ?? Data()
        do {
            let draft = try SpoolDraft(
                request: "items.add",
                params: .object([
                    "inputs": .array([
                        .object([
                            "kind": .string("data"), "mime": .string("image/svg+xml"),
                            "base64": .string(svg.base64EncodedString()),
                        ])
                    ])
                ]), sourceApp: "Squurl smoke")
            _ = try app.importer.spool.write(draft)
        } catch {
            check("Inbox entry spooled", false, "\(error)")
            return checks
        }
        var after = before
        let importDeadline = ContinuousClock.now + .seconds(importSeconds)
        while after <= before, ContinuousClock.now < importDeadline {
            try? await Task.sleep(for: .milliseconds(200))
            after = await call(client, "items.query", [:])?["total"] as? Int ?? after
        }
        let failed = await app.appCall("inbox.failed", [:])?["entries"] as? [Any]
        check(
            "Inbox entry imported", after == before + 1 && failed?.isEmpty == true,
            "items \(before) -> \(after), failed \(failed.map { "\($0.count)" } ?? "?")")
        return checks
    }

    /// One request over the socket; the result object, or nil on any error.
    static func call(_ client: SocketClient, _ command: String, _ params: [String: Any]) async
        -> [String: Any]?
    {
        let body: [String: Any] = [
            "v": 1, "id": "smoke-\(UUID().uuidString.prefix(8))", "command": command,
            "params": params,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: body),
            let reply = try? await client.request(data),
            let object = (try? JSONSerialization.jsonObject(with: reply)) as? [String: Any],
            object["status"] as? String == "ok"
        else { return nil }
        return object["result"] as? [String: Any]
    }
}
