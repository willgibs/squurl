import AppKit
import SquurlShell

/// What the library keeps for the later pages of a list goes once the window has stayed closed, by the
/// app's own hand: the shell only tells of it.
extension ShellSmoke {
    static func checkClosedWindow(
        _ host: ShellHost, _ library: LibraryHost, _ check: (String, Bool, String) -> Void
    ) async {
        let minute = host.closedForLong
        host.closedForLong = .milliseconds(20)
        var note = ""
        do {
            _ = try await evaluate(
                in: host,
                #"""
                const r = JSON.parse(await window.squurlBridge.request("core.request", JSON.stringify(
                  { v: 1, id: "smoke-closed", command: "items.query",
                    params: { sort: "by_color", limit: 1 } })));
                if (!r.result?.cursor) throw new Error(JSON.stringify(r).slice(0, 200));
                return JSON.stringify({});
                """#, [:])
        } catch { note = "; \(error)" }
        let kept = library.store.keptLists
        // It is still there, and what macOS tells of it late, from the check before this one, would end the
        // waiting that begins as a window closes.
        let isShown = host.isWindowShown
        host.isWindowShown = { _ in false }
        // As its closing tells it. The checks after this one need the window where it is.
        NotificationCenter.default.post(
            name: NSWindow.willCloseNotification, object: host.window)
        var left = kept
        for _ in 0..<400 where left > 0 {
            try? await Task.sleep(for: .milliseconds(25))
            left = min(left, library.store.keptLists)
        }
        host.closedForLong = minute
        host.isWindowShown = isShown
        NotificationCenter.default.post(
            name: NSWindow.didChangeOcclusionStateNotification, object: host.window)
        check(
            "what is kept for lists goes while the window stays closed", kept > 0 && left == 0,
            "\(kept) kept, then \(left)" + note)
    }
}
