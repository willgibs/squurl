import AppKit
import WebKit

/// The headless smoke check behind `Squurl --smoke`: load the bundled interface through
/// `squurl-app://`, round-trip bridge calls both ways, fetch a byte range through
/// `squurl-media://`, and confirm the 120 Hz override applied.
@MainActor
public enum ShellSmoke {
    /// Item the smoke resolver serves: 256 bytes, each equal to its offset.
    public static let mediaRef = MediaRef(id: "smoke", variant: "original")

    /// Writes the smoke media file into a fresh temporary folder and returns that folder.
    public static func makeMediaFolder() throws -> URL {
        let root = FileManager.default.temporaryDirectory.appending(
            path: "squurl-smoke-\(UUID().uuidString)")
        let folder = root.appending(path: mediaRef.id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data((0...255).map(UInt8.init)).write(
            to: folder.appending(path: "\(mediaRef.variant).bin"))
        return root
    }

    public struct Result: Sendable {
        public var passed: Bool
        public var checks: [(name: String, ok: Bool, detail: String)]

        public var report: String {
            let lines = checks.map { "  [\($0.ok ? "ok" : "FAIL")] \($0.name): \($0.detail)" }
            return (["smoke: \(passed ? "PASS" : "FAIL")"] + lines).joined(separator: "\n")
        }
    }

    public static func run(host: ShellHost) async -> Result {
        var checks: [(name: String, ok: Bool, detail: String)] = []
        func check(_ name: String, _ ok: Bool, _ detail: String) {
            checks.append((name, ok, detail))
        }

        check(
            "frame-rate override", host.frameRateStatus.isApplied, host.frameRateStatus.rawValue)

        let loaded = await host.waitForLoad()
        check(
            "interface loaded", loaded,
            host.lastLoadError ?? host.webView?.url?.absoluteString ?? "")
        guard loaded, let webView = host.webView else {
            return Result(passed: false, checks: checks)
        }

        do {
            let page = try await evaluate(webView, pageChecks)
            check(
                "origin is squurl-app",
                page["href"] as? String == ShellScheme.indexURL.absoluteString,
                page["href"] as? String ?? "?")
            check(
                "bridge injected", page["bridge"] as? String == "object", "\(page["bridge"] ?? "?")"
            )
            check(
                "interface rendered under CSP", page["rendered"] as? Bool == true,
                "root children: \(page["rootChildren"] ?? "?")")
            let violations = page["csp"] as? [String] ?? ["?"]
            check(
                "no CSP violations", violations.isEmpty, violations.joined(separator: ", "))
            check(
                "CSP enforced (eval blocked)", page["evalBlocked"] as? Bool == true,
                "\(page["evalBlocked"] ?? "?")")
            check("shell.ping round trip", page["ping"] as? Bool == true, "\(page["ping"] ?? "?")")
            check(
                "core commands reach the injected handler",
                page["coreRouted"] as? String == "unavailable", "\(page["coreRouted"] ?? "?")")
            check(
                "page sees override applied",
                page["frameRate"] as? String == FrameRateOverride.Status.applied.rawValue,
                "\(page["frameRate"] ?? "?")")
            check(
                "media range request",
                page["mediaStatus"] as? Int == 206
                    && page["mediaRange"] as? String == "bytes 10-19/256"
                    && page["mediaBytes"] as? String == "10,11,12,13,14,15,16,17,18,19",
                "\(page["mediaStatus"] ?? "?") \(page["mediaRange"] ?? "?")")
            check(
                "media traversal refused", page["traversalStatus"] as? Int == 404,
                "\(page["traversalStatus"] ?? "?")")

            let nonce = UUID().uuidString
            host.bridge.emit("shell.smoke", payload: #"{"nonce":"\#(nonce)"}"#)
            let event = try await evaluate(webView, "return await window.__squurlSmokeEvent")
            check(
                "native-to-page event", event["nonce"] as? String == nonce,
                "\(event["nonce"] ?? "none")")
        } catch {
            check("page checks ran", false, "\(error)")
        }

        if let window = host.window, let frame = window.contentView?.superview {
            let point = NSPoint(x: frame.bounds.midX, y: frame.bounds.maxY - 12)
            let hit = frame.hitTest(point).map { String(describing: type(of: $0)) } ?? "nil"
            checks.append(("title-bar hit view (info)", true, hit))
        }
        let passed = checks.allSatisfy(\.ok)
        return Result(passed: passed, checks: checks)
    }

    private static func evaluate(_ webView: WKWebView, _ body: String) async throws
        -> [String: Any]
    {
        let value = try await webView.callAsyncJavaScript(
            body, arguments: [:], in: nil, contentWorld: .page)
        guard let json = value as? String,
            let object = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
        else { return [:] }
        return object
    }

    private static let pageChecks = #"""
        const out = { href: location.href, bridge: typeof window.squurlBridge };
        const bridge = window.squurlBridge;
        const root = document.getElementById("root");
        for (let i = 0; i < 60 && !(root && root.childElementCount > 0); i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        out.rootChildren = root ? root.childElementCount : -1;
        out.rendered = out.rootChildren > 0;
        out.csp = [...(window.__squurlCSPViolations || [])];
        // Proves the policy is enforced, not merely unviolated (copied above, before this one).
        try { new Function("return 1")(); out.evalBlocked = false; } catch { out.evalBlocked = true; }
        if (!bridge) return JSON.stringify(out);

        const nonce = Math.random().toString(36).slice(2);
        out.ping = JSON.parse(await bridge.request("shell.ping", JSON.stringify({ nonce }))).nonce === nonce;
        try {
          await bridge.request("core.notConnected", "{}");
          out.coreRouted = "resolved";
        } catch (e) {
          out.coreRouted = e.code;
        }
        out.frameRate = JSON.parse(await bridge.request("shell.info", "{}")).frameRateOverride;

        const media = await fetch("squurl-media://media/smoke/original", { headers: { Range: "bytes=10-19" } });
        out.mediaStatus = media.status;
        out.mediaRange = media.headers.get("Content-Range");
        out.mediaBytes = [...new Uint8Array(await media.arrayBuffer())].join(",");
        try {
          out.traversalStatus = (await fetch("squurl-media://media/..%2F..%2Fetc/passwd")).status;
        } catch (e) {
          out.traversalStatus = String(e);
        }

        window.__squurlSmokeEvent = new Promise((resolve) => {
          const off = bridge.subscribe("shell.smoke", (payload) => { off(); resolve(payload); });
          setTimeout(() => resolve("{}"), 3000);
        });
        return JSON.stringify(out);
        """#
}
