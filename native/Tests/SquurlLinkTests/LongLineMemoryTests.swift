import Foundation
import SquurlLink
import SquurlMCP
import Testing

@testable import SquurlIPC

/// What long lines leave behind in the two processes that live for days: the app's core and an
/// agent's `squurl mcp`. Each is the built one, in a process of its own, so nothing else is in the
/// number. The lines are pictures from an agent that may only read: a picture that is turned down is
/// never decoded, and nothing after its line asks for as much memory again.
@Suite(.serialized, .enabled(if: BuiltTool.honoursSocketOverride, BuiltTool.releaseReason))
struct LongLineMemoryTests {
    static let pictureMegabytes = 8
    static let pictures = 40
    /// Room for a line and the parsers' copies of it, a few times over. Kept one by one, the lines
    /// alone are more than twice this.
    static let mostMegabytes = 150

    static let picture = String(repeating: "A", count: pictureMegabytes << 20)

    struct NotConnected: Error {}

    /// A rig with one agent that may read and not add.
    static func rig() async throws -> ServiceRig {
        let rig = try await ServiceRig()
        try await rig.turnAgentsOn()
        try await rig.app(
            "clients.create",
            [
                "kind": "agent", "label": "reader", "name": "Reader", "scopes": ["read"],
                "setup": "manual",
            ])
        return rig
    }

    @Test func theCoreKeepsNoneOfThePicturesItTurnsDown() async throws {
        let rig = try await Self.rig()
        defer { rig.stop() }
        let link = SocketCoreLink(
            identity: LinkIdentity(label: "reader", name: "Reader"),
            options: .init(
                location: SocketLocation(
                    supportFolder: rig.base + "/support", fallbackFolder: nil,
                    override: rig.socket)))
        let save = Data(
            (#"{"v":1,"id":"p","command":"items.add","params":{"inputs":[{"kind":"data","mime":"image/png","base64":""#
                + Self.picture + #""}]}}"#).utf8)
        guard case .connected = await link.connect() else { throw NotConnected() }
        for _ in 0..<Self.pictures {
            let answer = String(decoding: await link.send(save), as: UTF8.self)
            try #require(answer.contains("SCOPE_DENIED"), "\(answer.prefix(300))")
        }
        let left = rig.host.megabytes
        #expect(left > 0 && left < Self.mostMegabytes, "the core holds \(left) MB")
        await link.close()
    }

    @Test func theHelperKeepsNoneOfThePicturesItTurnsDown() async throws {
        let rig = try await Self.rig()
        defer { rig.stop() }
        let agent = try rig.launch(["mcp", "--client", "reader"])
        defer { agent.stop() }
        agent.send(
            #"{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}"#
        )
        _ = try await agent.line { $0.contains(#""id":0"#) }
        for id in 1...Self.pictures {
            agent.send(
                #"{"jsonrpc":"2.0","id":\#(id),"method":"tools/call","params":{"name":"add_items","arguments":{"inputs":[{"kind":"image","mime":"image/png","base64":"\#(Self.picture)"}]}}}"#
            )
            let answer = try await agent.line { jsonObject($0)?["id"] as? Int == id }
            try #require(answer.contains("SCOPE_DENIED"), "\(answer.prefix(300))")
        }
        let left = agent.megabytes
        #expect(left > 0 && left < Self.mostMegabytes, "the helper holds \(left) MB")
    }
}
