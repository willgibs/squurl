import Foundation
import SquurlModels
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
        let command = #""command":"# + literal
        let entry = #"{"type":"stdio",\#(command),"args":["mcp","--client","claude-code"]}"#
        #expect(
            try await text("claude_desktop")
                == #"{"mcpServers":{"squurl":{\#(command),"args":["mcp","--client","claude-desktop"]}}}"#
        )
        #expect(
            try await text("cursor")
                == #"{"mcpServers":{"squurl":{"type":"stdio",\#(command),"args":["mcp","--client","cursor"]}}}"#
        )
        #expect(
            try await text("vscode")
                == #"{"mcpServers":{"squurl":{"type":"stdio",\#(command),"args":["mcp","--client","vscode"],"tools":["*"]}}}"#
        )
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
}
