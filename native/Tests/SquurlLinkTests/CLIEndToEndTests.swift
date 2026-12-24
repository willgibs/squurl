import Foundation
import SquurlCore
import SquurlIPC
import SquurlModels
import SquurlService
import SquurlStore
import Testing

@testable import squurl

/// The command line against the real service and socket server, in a temporary folder.
@Suite struct CLIEndToEndTests {
    @Test func pairAddByPathThenFindIt() async throws {
        let base = "/private/tmp/sqe-" + String(UInt32.random(in: 0...UInt32.max), radix: 36)
        try FileManager.default.createDirectory(
            atPath: base + "/support", withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(atPath: base) }
        let store = try LibraryStore.create(
            at: URL(fileURLWithPath: base + "/Test.squurllibrary"), name: "Test")
        let core = Core(
            store: store, fetcher: MediaFetcher(transport: FakeFetchTransport()))
        try await core.start()
        let host = try await ServiceHost.start(
            core, in: URL(fileURLWithPath: base + "/support"), extensionOrigin: nil,
            interface: { _ in })
        defer { host.stopServing() }
        let location = SocketLocation(supportFolder: base + "/support", fallbackFolder: nil)

        // Not paired yet: add is refused without a prompt.
        let early = Printed()
        #expect(
            await CLI(link: cliLink(location), output: early.output())
                .add(CLI.AddRequest(texts: ["x"])) == 4)

        // Pair, and allow it as the app does.
        let printed = Printed()
        let pairing = CLI(link: cliLink(location), output: printed.output())
        let paired = Task { await pairing.pair(timeout: .seconds(30)) }
        let app: ClientIdentity = .app(id: ClientID(unchecked: "cli_01JD3S000000000000000000AP"))
        var requestID: String?
        for _ in 0..<200 {
            if requestID != nil { break }
            let list = await host.service.handle(
                Data(#"{"v":1,"id":"l","command":"clients.list","params":{}}"#.utf8), caller: app)
            let pending = (object(list)["result"] as? [String: Any])?["pending"] as? [[String: Any]]
            requestID = pending?.first?["requestId"] as? String
            if requestID == nil { try await Task.sleep(for: .milliseconds(50)) }
        }
        let id = try #require(requestID)
        let answer = await host.service.handle(
            Data(
                #"{"v":1,"id":"a","command":"clients.answerPairing","params":{"requestId":"\#(id)","allow":true}}"#
                    .utf8), caller: app)
        #expect(object(answer)["status"] as? String == "ok")
        #expect(await paired.value == 0)
        #expect(printed.out.last == "Allowed: read, add, organize.")

        // Add a small image by path, then find it.
        let png = Data(
            base64Encoded:
                "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGOwiq+xiq9hQKEAQrQGf77G3PgAAAAASUVORK5CYII="
        )!
        try png.write(to: URL(fileURLWithPath: base + "/poster.png"))
        let added = Printed()
        var request = CLI.AddRequest(inputs: ["poster.png"], title: "Kunsthalle poster")
        request.workingDirectory = base
        #expect(await CLI(link: cliLink(location), output: added.output()).add(request) == 0)
        let line = try #require(added.out.first)
        #expect(line.hasPrefix("added itm_"))
        let itemID = String(line.dropFirst("added ".count))

        let found = Printed()
        #expect(
            await CLI(link: cliLink(location), output: found.output())
                .search(CLI.SearchRequest(text: "kunsthalle")) == 0)
        #expect(found.out == ["\(itemID)\timage\tKunsthalle poster\t"])
        await core.stop()
    }
}
