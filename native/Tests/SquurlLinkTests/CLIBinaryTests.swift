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
        let (paired, _) = try await rig.pair(label: "cli", kind: "cli", scopes: nil) {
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
        #expect(found.out == "\(itemID)\timage\tKunsthalle poster\n")
        let token = try String(
            contentsOfFile: rig.base + "/support/credentials/cli.token", encoding: .utf8
        ).trimmingCharacters(in: .whitespacesAndNewlines)
        #expect(!token.isEmpty && !found.out.contains(token))
    }
}
