import Foundation
import SquurlIPC
import SquurlShell

/// The Activity page while an agent only reads. No change follows a read, so nothing but the
/// read's own `agent.activity` event can bring it onto the page, and the page asks for the history
/// as it hears of it: the event must come once the read is in the history.
extension ServiceSmoke {
    /// How long a read may take to show before it counts as never shown; the time it took is
    /// printed. The store's own wait is half a second.
    nonisolated static let readSeconds = 20

    /// Turns agents on, opens Settings at Activity, pairs an agent (read only) and reads as it with
    /// nothing else happening: the row must come. Leaves agents off and Settings closed.
    static func agentRead(_ app: AppService, page: Page) async -> [Check] {
        let name = "an agent's read shows on the Activity page with no change after it"
        do {
            let on = try await page(setAgents, ["on": true])
            guard on["status"] as? String == "ok" else { return [(name, false, "\(on)")] }
            // Before the agent asks to pair: Settings does not open under the consent panel.
            ShellSmoke.host?.bridge.emit("shell.settings")
            let opened = try await page(openActivity, ["ceiling": readSeconds * 1000])
            guard opened["open"] as? Bool == true else {
                return [(name, false, "the Activity page did not open: \(opened)")]
            }
            _ = try await page(armPairing, ["label": "smoke-agent"])
        } catch { return [(name, false, "\(error)")] }
        let hello = SocketHello(kind: .agent, label: "smoke-agent", name: "Smoke agent")
        let pair = Data(
            #"{"control":"pair","kind":"agent","label":"smoke-agent","name":"Smoke agent","scopes":["read"]}"#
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
        _ = try? await page(answerPairing, ["ceiling": pairSeconds * 1000])
        let client: SocketClient
        switch await connecting.value {
        case .success(let connected): client = connected
        case .failure(let error): return [(name, false, "the agent did not connect: \(error)")]
        }
        defer { client.close() }

        var shown: [String: Any] = [:]
        // The library may still be working on what the run added, and a change would bring the
        // read along: only a read with no `changes` event until it shows counts. Each read of the
        // same command counts up in the same row, so its words tell one from the next.
        for _ in 0..<3 {
            do {
                _ = try await page(armRead, [:])
                guard await call(client, "items.query", ["limit": 1]) != nil else {
                    shown = ["error": "the read was not answered"]
                    break
                }
                shown = try await page(awaitRead, ["ceiling": readSeconds * 1000])
            } catch { shown = ["error": "\(error)"] }
            if shown["changes"] as? Int == 0 { break }
        }
        _ = try? await page(closeSettings, [:])
        _ = try? await page(setAgents, ["on": false])
        return [
            (
                name,
                shown["words"] as? String != nil && shown["changes"] as? Int == 0,
                shown["error"] as? String
                    ?? "\(shown["words"] ?? "not shown") \(shown["after"] ?? "?") ms after its event,"
                    + " \(shown["changes"] ?? "?") changes meanwhile"
            )
        ]
    }

    static let setAgents = #"""
        return await window.squurlBridge.request("core.request", JSON.stringify({
          v: 1, id: "smoke-access", command: "clients.setAccess", params: { agentAccess: on } }));
        """#

    /// Opens the Activity page once Settings shows, and waits for its rows (what the run's own
    /// command-line client did).
    static let openActivity = #"""
        const end = Date.now() + ceiling;
        const until = async (find) => {
          while (!find() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
          return find();
        };
        const link = await until(() =>
          document.querySelector('.sq-settings-rail a[href="#activity"]'));
        link?.click();
        const row = await until(() =>
          document.querySelector(".sq-activity-page .sq-activity-row"));
        return JSON.stringify({ settings: !!link, open: !!row,
          page: document.querySelector(".sq-settings-main h1")?.textContent ?? null });
        """#

    /// Listens from here: what the agent's newest read says, the `changes` events, and when the
    /// read's event came.
    static let armRead = #"""
        const p = { changes: 0, event: 0,
          words: () => [...document.querySelectorAll(".sq-activity-session")]
            .find((s) => s.querySelector(".sq-activity-app")?.textContent === "Smoke agent")
            ?.querySelector(".sq-activity-row[data-read] .sq-activity-words")?.textContent ?? null };
        p.before = p.words();
        window.__squurlRead?.off();
        p.off = window.squurlBridge.subscribe("core.event", (payload) => {
          const e = JSON.parse(payload);
          if (e.event === "changes") p.changes += 1;
          if (e.event === "agent.activity") p.event ||= Date.now();
        });
        window.__squurlRead = p;
        return "{}";
        """#

    static let awaitRead = #"""
        const p = window.__squurlRead;
        const end = Date.now() + ceiling;
        while (p.words() === p.before && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
        const words = p.words();
        return JSON.stringify({ words: words === p.before ? null : words, changes: p.changes,
          after: p.event ? Date.now() - p.event : null });
        """#

    static let closeSettings = #"""
        window.__squurlRead?.off();
        document.querySelector('.sq-settings-rail [aria-label="Close Settings"]')?.click();
        return "{}";
        """#
}
