import Foundation
import SquurlModels
import Testing

@testable import SquurlIPC

/// What started a client is what macOS says of the process above it. A shell of the Mac's own stands in
/// for the apps: it is signed, and every Mac has it.
@Suite struct StartingAppTests {
    /// A shell that runs `sleep` below it, until `body` is done.
    func below<T>(_ body: (_ child: pid_t) async throws -> T) async throws -> T {
        let shell = Process()
        shell.executableURL = URL(filePath: "/bin/bash")
        shell.arguments = ["-c", "sleep 60 & echo $!; wait"]
        let out = Pipe()
        shell.standardOutput = out
        try shell.run()
        let line = try #require(
            String(data: out.fileHandleForReading.availableData, encoding: .utf8))
        let child = try #require(pid_t(line.trimmingCharacters(in: .whitespacesAndNewlines)))
        defer {
            kill(child, SIGTERM)
            shell.terminate()
        }
        return try await body(child)
    }

    func peer(_ pid: pid_t?) -> SocketPeer {
        SocketPeer(userID: getuid(), processID: pid, executablePath: nil)
    }

    static let shell = StartingApp.Signed(
        .cursor, requirement: "anchor apple and identifier \"com.apple.bash\"")

    @Test func itIsTheProcessRightAboveAsItIsSigned() async throws {
        try await below { child in
            #expect(StartingApp(apps: [Self.shell]).app(of: peer(child)) == .cursor)
            // Another name, or the same name by another maker, is not it.
            for other in [
                "anchor apple and identifier \"com.apple.zsh\"",
                "anchor apple generic and certificate leaf[subject.OU] = \"VDXQ22DGB9\" and identifier \"com.apple.bash\"",
            ] {
                let apps = [StartingApp.Signed(.vscode, requirement: other)]
                #expect(StartingApp(apps: apps).app(of: peer(child)) == nil)
            }
            #expect(StartingApp().app(of: peer(child)) == nil)
            // The shell itself was started by this test, not by a shell.
            #expect(StartingApp(apps: [Self.shell]).app(of: peer(getpid())) == nil)
        }
        #expect(StartingApp(apps: [Self.shell]).app(of: peer(nil)) == nil)
    }

    @Test func everyKnownRequirementIsOneMacOSReads() {
        for app in StartingApp.known {
            var read: SecRequirement?
            #expect(
                SecRequirementCreateWithString(app.requirement as CFString, [], &read)
                    == errSecSuccess, "\(app.app)")
        }
        #expect(!StartingApp.known.contains { $0.app == .claudeCode })
    }

    @Test func theWindowIsToldAndItIsKept() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        let hello = ClientHello(kind: "agent", label: "mine", name: "Cursor")
        let claim = PairingClaim(kind: "agent", label: "mine", name: "Cursor", scopes: ["read"])
        let ticket = try f.service.requestPairing(
            hello: hello, claim: claim, executablePath: nil, app: .vscode
        ).get()
        func told() async -> [String: Any]? { await f.call("clients.list").result }
        let asked = await told()?["pending"] as? [[String: Any]]
        // Its own word for its name does not count.
        #expect(asked?.first?["app"] as? String == "vscode")

        _ = await f.call("clients.answerPairing", ["requestId": ticket.requestId, "allow": true])
        func app() async -> String? {
            (await told()?["clients"] as? [[String: Any]])?.first?["app"] as? String
        }
        #expect(await app() == "vscode")
        f.relaunch()
        #expect(await app() == "vscode")

        // Started by something else the next time, it wears that, or its letter.
        let identity = try f.identity("mine")
        f.service.sessionClosed(f.service.sessionOpened(identity, startedBy: .cursor))
        #expect(await app() == "cursor")
        f.service.sessionClosed(f.service.sessionOpened(identity))
        #expect(await app() == nil)
    }

    @Test func anyOtherCallerIsNotTold() async throws {
        let f = Fixture()
        await f.setAccess(["agentAccess": true])
        _ = try f.service.requestPairing(
            hello: ClientHello(kind: "agent", label: "a", name: "A"),
            claim: PairingClaim(kind: "agent", label: "a", name: "A", scopes: ["read"]),
            executablePath: "/x/y", app: .cursor
        ).get()
        try await f.create("tool", kind: "cli")
        let tool = try f.identity("tool", kind: "cli")
        _ = f.service.sessionOpened(tool, startedBy: .vscode)
        let list = try f.service.list(for: tool)
        #expect(list.clients.count == 1 && list.clients.allSatisfy { $0.app == nil })
        #expect(list.pending.count == 1 && list.pending.allSatisfy { $0.app == nil })
        #expect(try f.service.list(for: f.app).pending.first?.app == .cursor)
    }

    @Test func aWordOfALaterVersionLeavesTheRegistryReadable() throws {
        let one = """
            {"id":"cli_01JZZZZZZZZZZZZZZZZZZZZZZZ","label":"a","name":"A","kind":"agent","scopes":["read"],\
            "state":"active","setup":"prompt","createdAt":0,"app":"some_new_app"}
            """
        let stored = try JSONDecoder().decode(StoredClient.self, from: Data(one.utf8))
        #expect(stored.app == "some_new_app")
        #expect(stored.app.flatMap(API.AgentAppSetup.init(rawValue:)) == nil)
    }
}
