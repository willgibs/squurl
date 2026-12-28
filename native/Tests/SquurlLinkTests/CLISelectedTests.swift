import Foundation
import SquurlIPC
import SquurlModels
import Testing

@testable import squurl

/// `squurl selected` (docs/protocols/cli.md): the items in the order the window shows them, and on
/// stderr what the lines do not say.
@Suite struct CLISelectedTests {
    private static func id(_ n: Int) -> String { "itm_01JD3V0000000000000000000\(n)" }

    /// What it prints when the core answers `view.get` with this.
    private func printed(_ view: String) async throws -> Printed {
        let app = try FakeApp { peer, _ in
            serve(peer) { command, params in
                switch command {
                case "view.get": return #""status":"ok","result":\#(view)"#
                case "items.get":
                    let ids = params["ids"] as? [String] ?? []
                    let items = ids.reversed().map {
                        #"{"id":"\#($0)","kind":"image","title":"Header"}"#
                    }
                    return
                        #""status":"ok","result":{"items":[\#(items.joined(separator: ","))],"missing":[]}"#
                default: return nil
                }
            }
        }
        defer { app.stop() }
        let printed = Printed()
        let cli = CLI(link: cliLink(app.location), output: printed.output())
        #expect(await cli.selected(limit: 100) == 0)
        return printed
    }

    @Test func theItemsInTheirOrder() async throws {
        let got = try await printed(
            #"{"window":true,"total":2,"itemIds":["\#(Self.id(2))","\#(Self.id(1))"],"cursor":null}"#
        )
        #expect(got.out.map { String($0.prefix(30)) } == [Self.id(2), Self.id(1)])
        #expect(got.err.isEmpty)
    }

    @Test func whatTheLinesDoNotSay() async throws {
        let open = try await printed(
            #"{"window":true,"itemId":"\#(Self.id(3))","total":0,"itemIds":[],"cursor":null}"#)
        #expect(open.out.count == 1)
        #expect(open.err == ["Nothing is selected; this item is open."])
        let closed = try await printed(#"{"window":false,"total":0,"itemIds":[],"cursor":null}"#)
        #expect(closed.out.isEmpty && closed.err == ["Squurl has no window open."])
        let some: [String: Any] = ["window": true, "itemIds": [Self.id(1)]]
        #expect(
            CLI.selectedLine(some, open: nil, total: 1000)
                == "1000 items are selected; these are the first 1.")
        #expect(CLI.selectedLine(some, open: nil, total: 1) == nil)
        #expect(
            CLI.selectedLine(["window": true, "nodes": [1, 2]], open: nil, total: 2)
                == "2 things are selected on a board.")
        #expect(try Selected.parse(["--limit", "500"]).limit == 500)
        #expect(throws: (any Error).self) { try Selected.parse(["--limit", "501"]) }
    }
}
