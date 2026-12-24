import Foundation
import Testing

/// The BUILT `squurl`, as a person runs it from a shell, against a debug service host in a
/// temporary folder (`ServiceRig`). Only `SQUURL_SOCKET=<support>/run/core.sock` points it
/// there: the token the app writes to `<support>/credentials` must be the one the tool reads.
@Suite(.enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
struct CLIBinaryTests {
    @Test func pairAddAndSearchWithTheBuiltTool() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }

        let notPaired = try await rig.run(["search", "x"])
        #expect(notPaired.code == 4)
        #expect(notPaired.out.isEmpty)

        // The host's `app` session sees the request and allows it, as the app would.
        let (paired, client) = try await rig.pair(label: "cli", kind: "cli", scopes: nil) {
            try await rig.run(["pair"])
        }
        #expect(paired.code == 0, "\(paired.err)")
        #expect(paired.out.hasSuffix("Allowed: read, add, organize.\n"))
        #expect(FileManager.default.fileExists(atPath: rig.base + "/support/credentials/cli.token"))

        // A relative path, resolved against the tool's working folder, not the host's.
        let png = try #require(Data(base64Encoded: MCPBinaryTests.png))
        try FileManager.default.createDirectory(
            atPath: rig.base + "/work", withIntermediateDirectories: true)
        try png.write(to: URL(fileURLWithPath: rig.base + "/work/poster.png"))
        let added = try await rig.run(
            ["add", "poster.png", "--title", "Kunsthalle poster"], in: rig.base + "/work")
        #expect(added.code == 0, "\(added.err)")
        #expect(added.out.hasPrefix("added itm_"))
        let itemID = added.out.dropFirst("added ".count).prefix { $0 != "\n" }

        let found = try await rig.run(["search", "kunsthalle"])
        #expect(found.code == 0)
        #expect(found.out == "\(itemID)\timage\tKunsthalle poster\t\n")
        let token = try String(
            contentsOfFile: rig.base + "/support/credentials/cli.token", encoding: .utf8
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(!token.isEmpty && !found.out.contains(token))

        // A contact sheet, as cli.md has it: the list, and where the picture lies.
        let sheet = try await rig.run(["rpc", "items.sheet", #"{"filter":{"text":"kunsthalle"}}"#])
        #expect(sheet.code == 0, "\(sheet.err)")
        let drawn = try #require(jsonObject(sheet.out))
        let entry = (drawn["entries"] as? [[String: Any]])?.first
        #expect(entry?["id"] as? String == String(itemID) && entry?["number"] as? Int == 1)
        let path = (drawn["picture"] as? [String: Any])?["path"] as? String ?? ""
        #expect(FileManager.default.contents(atPath: path)?.starts(with: [0xFF, 0xD8]) == true)

        // A link's own address is the fourth field; empty above, where the item has none.
        let link = try await rig.run(["add", "https://example.com/halle", "--title", "Halle"])
        #expect(link.code == 0, "\(link.err)")
        let linkID = link.out.dropFirst("added ".count).prefix { $0 != "\n" }
        let links = try await rig.run(["search", "halle", "--kind", "url"])
        #expect(links.out == "\(linkID)\turl\tHalle\thttps://example.com/halle\n")

        // A collection saved as a file is refused in words, alone and beside what is added; its
        // bytes tell it once the ending is lost.
        let head = Data([0x50, 0x4B, 3, 4]) + Data(count: 22) + Data([11, 0, 0, 0])
        for (name, bytes) in [
            ("Smart ring.squurl", Data("x".utf8)), ("ring.bin", head + Data("squurl.json".utf8)),
        ] {
            try bytes.write(to: URL(fileURLWithPath: rig.base + "/work/" + name))
            let refused = try await rig.run(["add", name], in: rig.base + "/work")
            #expect(refused.code != 0 && refused.out.isEmpty)
            #expect(
                refused.err
                    == "failed \(name): a collection saved as a file, made by a newer Squurl; update Squurl to open it\n"
            )
        }
        let mixed = try await rig.run(
            ["add", "Smart ring.squurl", "poster.png"], in: rig.base + "/work")
        #expect(mixed.code == 11 && mixed.out.hasPrefix("duplicate itm_"), "\(mixed)")

        // Revoked: every command, `pair` included, is refused as revoked (exit 4, the app's
        // message on stderr) and no new prompt reaches the app until the record is removed.
        let clientID = try #require(client["id"] as? String)
        _ = try await rig.app("clients.revoke", ["id": clientID])
        for arguments in [["search", "kunsthalle"], ["pair"]] {
            let refused = try await rig.run(arguments)
            #expect(refused.code == 4, "\(arguments): \(refused.err)")
            #expect(refused.out.isEmpty)
            #expect(refused.err.contains("was turned off"), "\(arguments): \(refused.err)")
        }
        let status = try await rig.run(["status"])
        #expect(status.code == 0)
        #expect(
            status.out.contains("not allowed. Squurl access for Command line was turned off"),
            "\(status)")
        #expect(rig.host.lines.count { ServiceRig.pairingRequest($0, label: "cli") != nil } == 1)
        _ = try await rig.app("clients.remove", ["id": clientID])
        let (repaired, _) = try await rig.pair(label: "cli", kind: "cli", scopes: nil) {
            try await rig.run(["pair"])
        }
        #expect(repaired.code == 0, "\(repaired.err)")
    }

    /// A change, then a read, then `undo --last`: the change is undone. `--last` asks for the
    /// command line's last change (`history.list` with `changes: true`), not its newest activity,
    /// which is the read.
    @Test func undoLastAfterAReadUndoesTheChange() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        let (paired, _) = try await rig.pair(label: "cli", kind: "cli", scopes: nil) {
            try await rig.run(["pair"])
        }
        #expect(paired.code == 0, "\(paired.err)")
        let png = try #require(Data(base64Encoded: MCPBinaryTests.png))
        try png.write(to: URL(fileURLWithPath: rig.base + "/poster.png"))
        let added = try await rig.run(["add", "poster.png"])
        #expect(added.code == 0, "\(added.err)")
        let id = String(added.out.dropFirst("added ".count).prefix { $0 != "\n" })
        #expect(try await rig.run(["show", id]).code == 0)
        let newest = try await rig.run(["history", "--mine", "--limit", "1"]).out
        #expect(newest.split(separator: "\t").dropFirst(2).first == "items.media", "\(newest)")

        let undone = try await rig.run(["undo", "--last"])
        #expect(undone.code == 0 && undone.out == "undone 1 activity\n", "\(undone)")
        #expect(try await rig.run(["show", id]).code == 6)
    }

    /// `show`, `tag`, `history`, `undo`, `trash`, `restore` and `rpc` with the built tool.
    @Test func showTagHistoryUndoAndRpcWithTheBuiltTool() async throws {
        let rig = try await ServiceRig()
        defer { rig.stop() }
        let (paired, _) = try await rig.pair(label: "cli", kind: "cli", scopes: nil) {
            try await rig.run(["pair"])
        }
        #expect(paired.code == 0, "\(paired.err)")

        let png = try #require(Data(base64Encoded: MCPBinaryTests.png))
        try png.write(to: URL(fileURLWithPath: rig.base + "/poster.png"))
        let added = try await rig.run(["add", "poster.png", "--title", "Kunsthalle"])
        #expect(added.code == 0, "\(added.err)")
        let id = String(added.out.dropFirst("added ".count).prefix { $0 != "\n" })

        let shown = try await rig.run(["show", id])
        #expect(shown.code == 0, "\(shown.err)")
        let lines = shown.out.split(separator: "\n").map(String.init)
        #expect(lines.contains("id: \(id)") && lines.contains("title: Kunsthalle"))
        let file = try #require(lines.first { $0.hasPrefix("file: /") }).dropFirst(6)
        #expect(FileManager.default.fileExists(atPath: String(file)))
        let unknown = try await rig.run(["show", "itm_01JD3V00000000000000000009"])
        #expect(unknown.code == 6 && unknown.out.isEmpty)

        let tagged = try await rig.run(["tag", "Swiss", id])
        #expect(tagged.out == "tagged 1, already 0, missing 0\n", "\(tagged)")
        #expect(try await rig.run(["tag", "Swiss", id]).out == "tagged 0, already 1, missing 0\n")
        let tagLine = try await rig.run(["show", id]).out
        #expect(tagLine.contains("tags: Swiss\n"))

        // The second `tag` changed nothing and so recorded no activity: the newest change is the
        // first, below the two reads of the `show` after it.
        let history = try await rig.run(["history", "--mine", "--limit", "5"])
        #expect(history.code == 0, "\(history.err)")
        let rows = history.out.split(separator: "\n").map {
            $0.split(separator: "\t", omittingEmptySubsequences: false)
        }
        #expect(rows.allSatisfy { $0.count == 5 })
        #expect(rows.prefix(3).map { $0[2] } == ["items.media", "items.get", "tags.add"])
        #expect(rows.prefix(2).map { $0[3] } == ["Looked at 1 picture", "Read 1 item"])
        let undone = try await rig.run(["undo", "--last"])
        #expect(undone.code == 0 && undone.out == "undone 1 activity\n", "\(undone)")
        #expect(try await rig.run(["show", id]).out.contains("tags: \n"))
        #expect(try await rig.run(["undo"]).code == 64)

        let trashed = try await rig.run(["trash", id])
        #expect(trashed.out == "trashed 1, unchanged 0, missing 0\n", "\(trashed)")
        #expect(try await rig.run(["show", id]).out.contains("trashedAt: "))
        let restored = try await rig.run(["restore", id])
        #expect(restored.out == "restored 1, unchanged 0, missing 0\n", "\(restored)")

        let info = try await rig.run(["rpc", "library.info"])
        #expect(info.code == 0)
        let caller = object(Data(info.out.utf8))["caller"] as? [String: Any]
        #expect(caller?["kind"] as? String == "cli")
        let query = try await rig.run(["rpc", "items.get", "{\"ids\":[\"\(id)\"]}"])
        #expect((object(Data(query.out.utf8))["items"] as? [Any])?.count == 1)
        // Deleting for ever and emptying Trash need a scope no command line holds.
        for name in ["items.deleteForever", "items.emptyTrash"] {
            let refused = try await rig.run(["rpc", name, "{\"ids\":[\"\(id)\"]}"])
            #expect(refused.code == 5, "\(name): \(refused)")
            #expect(refused.out.isEmpty)
        }
        let badParams = try await rig.run(["rpc", "library.info", "[1]"])
        #expect(badParams.code == 64)

        let stream = try rig.launch(["rpc", "--stdio"])
        defer { stream.stop() }
        stream.send(#"{"v":1,"id":"one","command":"library.info","params":{}}"#)
        // Each answer reaches the pipe before the next request is sent (stdout is flushed).
        _ = try await stream.line(within: .seconds(30)) { $0.contains(#""id":"one""#) }
        stream.send(#"{"v":1,"id":"two","command":"items.get","params":{"ids":["\#(id)"]}}"#)
        let code = await stream.finish()
        #expect(code == 0)
        let out = String(decoding: stream.stdout, as: UTF8.self).split(separator: "\n")
        #expect(out.count == 2)
        #expect(object(Data(out[0].utf8))["id"] as? String == "one")
        #expect(object(Data(out[1].utf8))["status"] as? String == "ok")
    }
}
