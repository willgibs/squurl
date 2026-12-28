import Foundation
import SquurlIPC
import SquurlShell

/// What an agent app hears of the window: the built `squurl mcp`, run as such an app runs it, pairs
/// and asks `get_selection` while the page has a selection. It is the Debug app's helper
/// that a script starts (`SQUURL_SMOKE_MCP`, from smoke.sh), the only one that can be pointed at this
/// run's own folder.
extension ServiceSmoke {
    nonisolated static let askSeconds = 10

    static func selected(_ app: AppService, page: Page) async -> [Check] {
        let name = "an agent app is told what is selected in the window, through squurl mcp"
        guard let path = ProcessInfo.processInfo.environment["SQUURL_SMOKE_MCP"],
            FileManager.default.isExecutableFile(atPath: path)
        else { return [(name, false, "SQUURL_SMOKE_MCP names no script")] }
        do {
            let on = try await page(setAgents, ["on": true])
            guard on["status"] as? String == "ok" else { return [(name, false, "\(on)")] }
            _ = try await page(armPairing, ["label": "smoke-mcp"])
            let shown = try await page(selectSome, ["ceiling": askSeconds * 1000])
            let expected = shown["ids"] as? [String] ?? []
            guard expected.count > 1 else { return [(name, false, "selected: \(shown)")] }

            let socket = app.paths.socket.primarySocket
            async let answer = ask(path, socket: socket)
            _ = try await page(answerPairing, ["ceiling": pairSeconds * 1000])
            let said = await answer
            _ = try? await page(setAgents, ["on": false])
            let content = said?["structuredContent"] as? [String: Any]
            let told = (content?["items"] as? [[String: Any]])?.compactMap { $0["id"] as? String }
            return [
                (
                    name, told == expected && content?["total"] as? Int == expected.count,
                    "\(expected.count) selected, told of \(told?.count ?? 0)"
                        + (told == expected ? "" : ": \(said ?? [:])".prefix(400))
                )
            ]
        } catch {
            _ = try? await page(setAgents, ["on": false])
            return [(name, false, "\(error)")]
        }
    }

    /// Runs the helper for one call and returns the call's result; nil when it said nothing in time.
    nonisolated private static func ask(_ path: String, socket: String) async -> [String: Any]? {
        let reply = await Task.detached { () -> Data? in
            let process = Process()
            process.executableURL = URL(filePath: path)
            process.arguments = [socket]
            process.environment = ProcessInfo.processInfo.environment.merging(
                ["HOME": NSTemporaryDirectory()]) { $1 }
            let (input, output) = (Pipe(), Pipe())
            process.standardInput = input
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            guard (try? process.run()) != nil else { return nil }
            let tooLong = DispatchWorkItem { process.terminate() }
            DispatchQueue.global().asyncAfter(
                deadline: .now() + .seconds(pairSeconds + askSeconds), execute: tooLong)
            defer {
                tooLong.cancel()
                try? input.fileHandleForWriting.close()
                process.waitUntilExit()
            }
            try? input.fileHandleForWriting.write(contentsOf: Data(session.utf8))
            var heard = Data()
            while true {
                let more = output.fileHandleForReading.availableData
                if more.isEmpty { return nil }
                heard += more
                let lines = heard.split(
                    separator: UInt8(ascii: "\n"), omittingEmptySubsequences: true)
                for line in lines {
                    let object =
                        try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any]
                    if object?["id"] as? Int == 2 { return Data(line) }
                }
            }
        }.value
        let object = reply.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        return object?["result"] as? [String: Any]
    }

    nonisolated private static let session = #"""
        {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"Smoke app","version":"1"}}}
        {"jsonrpc":"2.0","method":"notifications/initialized"}
        {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_selection","arguments":{}}}

        """#

    /// Selects an item and, with a Shift-click, those up to a few further on; answers their ids in the
    /// order of the grid, by the core's list.
    private static let selectSome = #"""
        const end = Date.now() + ceiling;
        const until = async (find) => {
          while (!find() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
          return !!find();
        };
        const { rows } = await window.__squurlBoot.client.call("items.query", { sort: "newest" });
        const ids = rows.map((r) => r[0]);
        const chosen = () => [...document.querySelectorAll('.sq-grid [aria-selected="true"]')]
          .map((c) => Number(c.dataset.idx)).sort((a, b) => a - b);
        window.squurlBridge._deliver(
          JSON.stringify([["shell.showItem", JSON.stringify({ id: ids[0] })]]));
        if (!await until(() => chosen().length === 1)) return JSON.stringify({ why: "none selected" });
        const last = [...document.querySelectorAll(".sq-grid [data-idx]")]
          .filter((c) => Number(c.dataset.idx) <= chosen()[0] + 3).pop();
        last.dispatchEvent(new MouseEvent("click", { shiftKey: true, bubbles: true, cancelable: true }));
        if (!await until(() => chosen().length > 1))
          return JSON.stringify({ why: `one selected, then ${last.dataset.idx} with Shift` });
        // Longer than the window waits before it says what is selected.
        await new Promise((r) => setTimeout(r, 1000));
        return JSON.stringify({ ids: chosen().map((i) => ids[i]) });
        """#
}
