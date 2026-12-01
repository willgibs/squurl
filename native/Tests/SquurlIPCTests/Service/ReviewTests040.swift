import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlIPC

/// The review of the 0.4.0 service: what a reset may delete, and setup text for a helper path
/// the person chose (the app's folder name is theirs).
@Suite struct ReviewTests040 {
    @Test func aResetDeletesOnlyClientTokens() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        try await f.create("cursor")
        try await f.create("other", kind: "cli")
        let creds = f.folder.appendingPathComponent("credentials")
        // Written by the app beside the tokens, and a write of it still under way.
        let others = [
            "extension-origins.json", ".extension-origins.json.0123456789abcdef.tmp", "notes.txt",
        ]
        for name in others {
            try Data("x".utf8).write(to: creds.appendingPathComponent(name))
        }
        #expect((await f.call("clients.resetRegistry")).ok)
        #expect(f.token("cursor") == nil)
        #expect(f.token("other") == nil)
        for name in others {
            #expect(
                FileManager.default.fileExists(atPath: creds.appendingPathComponent(name).path),
                "\(name) was deleted")
        }
    }

    @Test func setupTextQuotesAnyHelperPathAsTheMockDoes() async throws {
        let f = Fixture()
        let helper =
            "/Users/x/My \"Apps\" $HOME `id` \\ it's\n\t\u{1}\u{7F}\u{2028}é/Squurl.app/Contents/Helpers/squurl"
        f.helperPath = helper
        f.relaunch()
        func text(_ setup: String) async throws -> String {
            let r = await f.call("clients.setupText", ["setup": setup])
            let result = try #require(r.result, "\(r.json)")
            #expect(result["helperPath"] as? String == helper)
            return try #require(result["text"] as? String)
        }
        // As JSON.stringify writes it (the mock's setupText, run on this path).
        let literal =
            #""/Users/x/My \"Apps\" $HOME `id` \\ it's\n\t\u0001"# + "\u{7F}\u{2028}é"
            + #"/Squurl.app/Contents/Helpers/squurl""#
        let entry =
            #"{"type":"stdio","command":\#(literal),"args":["mcp","--client","claude-code"]}"#
        for (setup, client) in [
            ("claude_desktop", "claude-desktop"), ("cursor", "cursor"), ("vscode", "vscode"),
        ] {
            let json = try await text(setup)
            #expect(json.contains("\n      " + #""command": "# + literal + ",\n"), "\(setup)")
            // Valid JSON that names the helper exactly.
            let root = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
            let servers = try #require(root?["mcpServers"] as? [String: Any], "\(setup)")
            let squurl = try #require(servers["squurl"] as? [String: Any], "\(setup)")
            #expect(squurl["command"] as? String == helper, "\(setup)")
            #expect(squurl["args"] as? [String] == ["mcp", "--client", client], "\(setup)")
        }
        let shell = try await text("claude_code")
        #expect(
            shell
                == "claude mcp add-json --scope user squurl '"
                + entry.replacingOccurrences(of: "'", with: #"'\''"#) + "'")
        // The shell hands `claude` exactly the entry: nothing expands, nothing else runs.
        let prefix = "claude mcp add-json --scope user squurl "
        #expect(shell.hasPrefix(prefix))
        for sh in ["/bin/sh", "/bin/zsh", "/bin/bash"] {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: sh)
            p.arguments = ["-c", "printf %s " + shell.dropFirst(prefix.count)]
            p.environment = ["HOME": "/nowhere", "PATH": "/usr/bin:/bin"]
            let out = Pipe()
            p.standardOutput = out
            try p.run()
            let data = out.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            #expect(String(decoding: data, as: UTF8.self) == entry, "\(sh)")
        }
    }

    /// Over the real socket, the four 0.4.0 service commands are the person's alone, and no
    /// pairing event reaches a socket client, whatever it asked for in `hello`.
    @Test func overTheSocketOnlyTheAppMayCallThemAndNoPairingEventLeaks() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let rig = try JoinRig(f)
        defer { rig.finish() }
        let events = Mutex<[API.Event]>([])
        let join = rig.join
        f.service.setHooks(
            ServiceHooks(
                directive: { join.apply($0) },
                pairing: { e in events.withLock { $0.append(e) } }))
        let wanted: Set<String> = ["client.pairingRequested", "client.pairingResolved", "changes"]
        func open(_ label: String, _ kind: API.ClientKind, origin: String? = nil) async throws
            -> RawSocket
        {
            try await f.create(
                label, kind: kind.rawValue, setup: kind == .extension ? "extension" : "manual")
            let socket = try RawSocket(path: rig.server.path)
            let hello = SocketHello(
                kind: kind, label: label, name: label, token: f.token(label), origin: origin,
                events: wanted)
            let welcome = try await socket.handshake(hello)
            #expect(welcome["control"] as? String == "welcome", "\(welcome)")
            return socket
        }
        let agent = try await open("agent", .agent)
        let cli = try await open("cli", .cli)
        let ext = try await open(
            "chrome", .extension, origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/")
        let paused = try await open("paused", .cli)
        let list = try #require(
            (await f.call("clients.list")).result?["clients"] as? [[String: Any]])
        func id(_ label: String) throws -> String {
            try #require(list.first { $0["label"] as? String == label }?["id"] as? String)
        }
        #expect((await f.call("clients.setPaused", ["id": try id("paused"), "paused": true])).ok)
        #expect((try await line(paused))["state"] as? String == "paused")
        // A client still in its handshake.
        let (waiting, unpaired) = try await rig.connect("newcomer", kind: .cli)
        #expect(unpaired["canRequest"] as? Bool == true)
        let target = try id("cli")
        let calls: [(String, [String: Any])] = [
            ("clients.setPaused", ["id": target, "paused": true]),
            ("clients.remove", ["id": target]),
            ("clients.resetRegistry", [:]),
            ("clients.setupText", ["setup": "cursor"]),
        ]
        let sockets: [(RawSocket, String, String)] = [
            (agent, "SCOPE_DENIED", "agent"), (cli, "SCOPE_DENIED", "cli"),
            (ext, "SCOPE_DENIED", "extension"), (paused, "ACCESS_DENIED", "paused"),
            (waiting, "ACCESS_DENIED", "handshake"),
        ]
        for (n, (command, params)) in calls.enumerated() {
            let line = try JSONSerialization.data(
                withJSONObject: ["v": 1, "id": "r-\(n)", "command": command, "params": params])
            for (socket, code, who) in sockets {
                try await socket.writeLine(line)
                let r = Response(try #require(try await socket.readLine()))
                #expect(r.code == code, "\(command) as \(who): \(r.json)")
            }
        }
        // Nothing changed: the cli is neither paused nor removed, and nothing was reset.
        let after = try #require((await f.call("clients.list")).result)
        let clients = try #require(after["clients"] as? [[String: Any]])
        #expect(clients.count == 4)
        #expect(clients.first { $0["id"] as? String == target }?["paused"] as? Bool == false)
        #expect(after["agentAccess"] as? Bool == true)
        // A request arrives and is answered: the app hears both, no socket client hears either.
        try await waiting.writeLine(
            Control.serialize(["control": "pair", "kind": "cli", "label": "newcomer"]))
        #expect((try await line(waiting))["state"] as? String == "pending")
        let pending = (await f.call("clients.list")).result?["pending"] as? [[String: Any]]
        let requestId = try #require(pending?.first?["requestId"] as? String)
        #expect(
            (await f.call("clients.answerPairing", ["requestId": requestId, "allow": false])).ok)
        #expect(events.withLock { $0.count } == 2)
        for (socket, _, who) in sockets where who != "handshake" {
            try await socket.writeLine(request("last"))
            let next = try #require(try await socket.readLine())
            #expect(json(next)["id"] as? String == "last", "\(who) got \(json(next))")
        }
    }

    /// The schema caps `text` at 4,096: a helper path whose setup text would not fit is
    /// refused, never sent out of contract.
    @Test func setupTextThatWouldNotFitIsRefused() async throws {
        let f = Fixture()
        f.helperPath = "/" + String(repeating: "\u{1}", count: 700)
        f.relaunch()
        let r = await f.call("clients.setupText", ["setup": "vscode"])
        #expect(r.code == "INTERNAL", "\(r.json)")
        #expect(r.reason == "helper_missing")
    }

    /// The app's pairing hook calls into the bridge and may call back into the service: it
    /// runs outside the service's lock.
    @Test func thePairingHookMayCallBackIntoTheService() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let service = f.service!
        let app = f.app
        let seen = Mutex(0)
        service.setHooks(
            ServiceHooks(pairing: { _ in
                service.sweep()
                _ = service.checkAccess(app)
                seen.withLock { $0 += 1 }
            }))
        let ticket = try #require(f.pair("cli", kind: "cli").success)
        #expect((await f.call("clients.resetRegistry")).ok)
        #expect(await ticket.outcome() == .cancelled)
        #expect(seen.withLock { $0 } == 2)
    }
}
