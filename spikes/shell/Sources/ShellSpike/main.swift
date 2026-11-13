import AppKit
import Quartz
import WebKit

// Usage:
//   ShellSpike gen <generatedDir>
//   ShellSpike --test <fps|fps-anim|media|images|bridge|chrome|islands|sampler|demo>
//              [--no60] [--format jpeg|heic] [--web <dir>] [--media <dir>] [--out <file>]

struct Options {
    var test = "demo"
    var no60 = false
    var coi = false
    var format = "jpeg"
    var web = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    var media = URL(fileURLWithPath: ".")
    var out: URL?
    var timeout: Double = 30
    /// Any other `--key value` pair is passed to the page as a query parameter.
    var pageParams: [URLQueryItem] = []

    static func parse() -> Options {
        var o = Options()
        var it = CommandLine.arguments.dropFirst().makeIterator()
        while let a = it.next() {
            switch a {
            case "--test": o.test = it.next() ?? o.test
            case "--no60": o.no60 = true
            case "--coi": o.coi = true
            case "--format": o.format = it.next() ?? o.format
            case "--web": o.web = URL(fileURLWithPath: it.next()!).absoluteURL.standardizedFileURL
            case "--media": o.media = URL(fileURLWithPath: it.next()!).absoluteURL.standardizedFileURL
            case "--out": o.out = URL(fileURLWithPath: it.next()!)
            case "--timeout": o.timeout = Double(it.next()!) ?? 30
            default:
                if a.hasPrefix("--") { o.pageParams.append(URLQueryItem(name: String(a.dropFirst(2)), value: it.next())) }
            }
        }
        return o
    }
}

if CommandLine.arguments.count >= 3, CommandLine.arguments[1] == "gen" {
    let dir = URL(fileURLWithPath: CommandLine.arguments[2])
    try FileManager.default.createDirectory(at: dir.appendingPathComponent("video"), withIntermediateDirectories: true)
    let t0 = Date()
    try AssetGen.makeVideo(at: dir.appendingPathComponent("video/test.mp4"))
    let info = try AssetGen.makeThumbnails(in: dir.appendingPathComponent("thumbs"))
    print("generated in \(String(format: "%.1f", Date().timeIntervalSince(t0)))s: \(info)")
    exit(0)
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    let opts = Options.parse()
    var controller: ShellWindowController!
    var media: MediaSchemeHandler!
    var webView: ShellWebView { controller.webView }
    var nativeInfo: [String: Any] = [:]
    let launchedAt = CACurrentMediaTime()
    var echoArrivals: [Double] = []

    func applicationDidFinishLaunching(_ n: Notification) {
        NSApp.setActivationPolicy(.regular)
        let config = WKWebViewConfiguration()
        let appHandler = AppSchemeHandler(root: opts.web)
        appHandler.crossOriginIsolated = opts.coi
        media = MediaSchemeHandler(root: opts.media)
        config.setURLSchemeHandler(appHandler, forURLScheme: "squurl-app")
        config.setURLSchemeHandler(media, forURLScheme: "squurl-media")
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "squurl")
        nativeInfo["near60Before"] = PrivatePrefs.isEnabled(config.preferences, key: "PreferPageRenderingUpdatesNear60FPSEnabled") ?? NSNull()
        if opts.no60 {
            nativeInfo["no60Applied"] = PrivatePrefs.set(config.preferences, key: "PreferPageRenderingUpdatesNear60FPSEnabled", enabled: false)
        }
        nativeInfo["near60After"] = PrivatePrefs.isEnabled(config.preferences, key: "PreferPageRenderingUpdatesNear60FPSEnabled") ?? NSNull()
        nativeInfo["frameRelatedFeatures"] = PrivatePrefs.frameRelated(config.preferences)

        controller = ShellWindowController(configuration: config, transparent: true)
        webView.navigationDelegate = self
        let screen = controller.placeOnHighRefreshScreen()
        controller.window.makeKeyAndOrderFront(nil)
        controller.window.orderFrontRegardless()
        NSApp.activate(ignoringOtherApps: true)
        controller.positionTrafficLights()
        nativeInfo["targetScreen"] = screen.map(describe) ?? NSNull()
        nativeInfo["screens"] = NSScreen.screens.map(describe)

        var comps = URLComponents(string: "squurl-app://app/index.html")!
        comps.queryItems = [URLQueryItem(name: "test", value: opts.test), URLQueryItem(name: "format", value: opts.format)] + opts.pageParams
        webView.load(URLRequest(url: comps.url!))

        if opts.test != "demo" {
            DispatchQueue.main.asyncAfter(deadline: .now() + opts.timeout) { [self] in
                finish(["error": "timeout after \(opts.timeout)s"])
            }
        }
    }

    func describe(_ s: NSScreen) -> [String: Any] {
        let id = (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
        return ["name": s.localizedName, "maxFPS": s.maximumFramesPerSecond, "builtin": CGDisplayIsBuiltin(id) != 0,
                "frame": NSStringFromRect(s.frame)]
    }

    func windowState() -> [String: Any] {
        let w = controller.window
        return ["screen": w.screen.map(describe) ?? NSNull(), "appActive": NSApp.isActive, "key": w.isKeyWindow,
                "visible": w.occlusionState.contains(.visible), "frame": NSStringFromRect(w.frame)]
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(["error": "\(error)"]) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(["error": "\(error)"]) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(["error": "web content process terminated"]) }

    // MARK: Bridge

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(nil, "bad message"); return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        switch cmd {
        case "echo":
            echoArrivals.append(CACurrentMediaTime())
            replyHandler(args, nil)
        case "echo.stats":
            // Gaps between consecutive sequential echo arrivals == one full page round trip (µs resolution).
            let gaps = zip(echoArrivals.dropFirst(), echoArrivals).map { ($0 - $1) * 1000 }
            echoArrivals.removeAll()
            replyHandler(stats(gaps), nil)
        case "bigPage":
            let n = args["n"] as? Int ?? 1000
            replyHandler((0..<n).map { ["id": "item_\($0)", "w": 400, "h": 300 + $0 % 400] }, nil)
        case "bigPageJSON":
            // Same records, but encoded natively and sent as one string (JSON.parse on the page).
            struct Rec: Encodable { let id: String; let w: Int; let h: Int }
            let n = args["n"] as? Int ?? 1000
            let data = try! JSONEncoder().encode((0..<n).map { Rec(id: "item_\($0)", w: 400, h: 300 + $0 % 400) })
            replyHandler(String(decoding: data, as: UTF8.self), nil)
        case "native.info":
            replyHandler(nativeInfo.merging(["window": windowState()]) { a, _ in a }, nil)
        case "native.displayLinkSample":
            sampleDisplayLink(seconds: args["seconds"] as? Double ?? 1) { replyHandler($0, nil) }
        case "layers.sample":
            sampleLayers(seconds: args["seconds"] as? Double ?? 1) { replyHandler($0, nil) }
        case "push.run":
            Task { @MainActor in replyHandler(await self.pushBenchmark(n: args["n"] as? Int ?? 1000), nil) }
        case "chrome.setDragRegions":
            webView.dragRects = rects(args["drag"]); webView.noDragRects = rects(args["noDrag"])
            replyHandler(["drag": webView.dragRects.count, "noDrag": webView.noDragRects.count], nil)
        case "chrome.check":
            chromeCheck(args) { replyHandler($0, nil) }
        case "menu.show":
            if (args["auto"] as? Bool) == true { NativeIslands.shared.autoPickMenuIndex = args["autoIndex"] as? Int ?? 0 }
            let p = CGPoint(x: args["x"] as? Double ?? 0, y: args["y"] as? Double ?? 0)
            // Defer out of the IPC callback so the nested tracking loop doesn't run inside it.
            DispatchQueue.main.async { [self] in
                replyHandler(NativeIslands.shared.showMenu(in: webView, at: p, items: args["items"] as? [[String: Any]] ?? []), nil)
            }
        case "drag.start":
            let files = (args["files"] as? [String] ?? []).map { opts.media.appendingPathComponent($0) }
            if (args["synthetic"] as? Bool) == true {
                let center = webView.convert(NSPoint(x: 200, y: 200), to: nil)
                webView.lastMouseDragged = NSEvent.mouseEvent(with: .leftMouseDragged, location: center, modifierFlags: [],
                    timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: controller.window.windowNumber,
                    context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
            }
            var replied = false
            NativeIslands.shared.startFileDrag(in: webView, files: files) { r in
                if !replied { replied = true; replyHandler(r, nil) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + (args["timeout"] as? Double ?? 3)) {
                if !replied { replied = true; replyHandler(["ok": false, "timedOut": true, "events": NativeIslands.shared.events], nil) }
            }
        case "color.sample":
            if let probe = args["probeAfter"] as? Double {
                // Unattended: report which processes own new on-screen windows, then return without a pick.
                let before = onScreenWindowOwners()
                NativeIslands.shared.sampleColor { _ in }
                DispatchQueue.main.asyncAfter(deadline: .now() + probe) {
                    let after = self.onScreenWindowOwners()
                    replyHandler(["newWindowOwners": after.filter { !before.contains($0) }.map { "\($0.owner) layer=\($0.layer)" }], nil)
                }
            } else {
                NativeIslands.shared.sampleColor { replyHandler($0, nil) }
            }
        case "quicklook.open":
            let files = (args["files"] as? [String] ?? []).map { opts.media.appendingPathComponent($0) }
            var r = NativeIslands.shared.quickLook(in: webView, files: files)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                let panel = QLPreviewPanel.shared()!
                r["visibleAfter1s"] = panel.isVisible
                r["currentItem"] = (panel.currentPreviewItem?.previewItemURL)?.lastPathComponent ?? NSNull()
                if (args["close"] as? Bool) == true { panel.orderOut(nil) }
                replyHandler(r, nil)
            }
        case "test.done":
            replyHandler(true, nil)
            finish(args)
        case "log":
            FileHandle.standardError.write("[page] \(args["msg"] ?? "")\n".data(using: .utf8)!)
            replyHandler(true, nil)
        default:
            replyHandler(nil, "unknown command \(cmd)")
        }
    }

    struct WinKey: Hashable { let owner: String; let layer: Int; let number: Int }
    func onScreenWindowOwners() -> [WinKey] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
        return list.map { WinKey(owner: $0[kCGWindowOwnerName as String] as? String ?? "?",
                                 layer: $0[kCGWindowLayer as String] as? Int ?? 0, number: $0[kCGWindowNumber as String] as? Int ?? 0) }
    }

    func rects(_ any: Any?) -> [CGRect] {
        (any as? [[String: Double]] ?? []).map { CGRect(x: $0["x"] ?? 0, y: $0["y"] ?? 0, width: $0["w"] ?? 0, height: $0["h"] ?? 0) }
    }

    // MARK: Measurements

    var dlTarget: DisplayLinkTarget?
    func sampleDisplayLink(seconds: Double, done: @escaping ([String: Any]) -> Void) {
        let t = DisplayLinkTarget(seconds: seconds) { stamps in
            let d = zip(stamps.dropFirst(), stamps).map { ($0 - $1) * 1000 }
            done(["ticks": stamps.count, "medianMs": median(d), "screen": self.controller.window.screen?.localizedName ?? "?"])
        }
        dlTarget = t
        t.start(on: webView)
    }

    /// Walks the web view's (UI-process, remote) layer tree on every display-link tick and
    /// counts how often each layer's model or presentation transform changes.
    func sampleLayers(seconds: Double, done: @escaping ([String: Any]) -> Void) {
        var last: [ObjectIdentifier: String] = [:]
        var changes: [ObjectIdentifier: Int] = [:]
        var info: [ObjectIdentifier: [String: Any]] = [:]
        var ticks = 0
        func walk(_ l: CALayer, _ f: (CALayer) -> Void) { f(l); l.sublayers?.forEach { walk($0, f) } }
        let t = DisplayLinkTarget(seconds: seconds, onTick: { [self] in
            ticks += 1
            guard let root = webView.layer else { return }
            walk(root) { l in
                let id = ObjectIdentifier(l)
                let pres = l.presentation()
                let sig = "\(l.transform.m11),\(l.transform.m12),\(l.position)|\(pres?.transform.m11 ?? 0),\(pres?.transform.m12 ?? 0),\(pres?.position ?? .zero)"
                if let prev = last[id], prev != sig { changes[id, default: 0] += 1 }
                last[id] = sig
                if info[id] == nil, let keys = l.animationKeys(), !keys.isEmpty {
                    info[id] = ["class": String(describing: type(of: l)), "keys": keys,
                                "anims": keys.compactMap { k -> [String: Any]? in
                                    guard let a = l.animation(forKey: k) else { return nil }
                                    let r = a.preferredFrameRateRange
                                    return ["key": k, "type": String(describing: type(of: a)),
                                            "frameRateRange": [r.minimum, r.maximum, r.preferred ?? 0]]
                                }]
                }
            }
        }) { _ in
            var layerCount = 0
            if let root = self.webView.layer { walk(root) { _ in layerCount += 1 } }
            let changing = changes.sorted { $0.value > $1.value }.prefix(8).map { ["changesPerSec": Double($0.value) / seconds, "animated": info[$0.key] ?? NSNull()] as [String: Any] }
            done(["ticks": ticks, "layerCount": layerCount, "changingLayers": changing,
                  "animatedLayers": Array(info.values.prefix(8))])
        }
        dlTarget = t
        t.start(on: webView)
    }

    @MainActor
    func pushBenchmark(n: Int) async -> [String: Any] {
        var seq: [Double] = []
        for i in 0..<n {
            let t0 = CACurrentMediaTime()
            _ = try? await webView.callAsyncJavaScript("return window.__squurlPush(e)",
                arguments: ["e": ["i": i, "sentAt": Date().timeIntervalSince1970 * 1000]], contentWorld: .page)
            seq.append((CACurrentMediaTime() - t0) * 1000)
        }
        // Burst: fire n pushes without awaiting each, then wait for all completions.
        let t0 = CACurrentMediaTime()
        var remaining = n
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            for i in 0..<n {
                webView.callAsyncJavaScript("return window.__squurlPush(e)",
                    arguments: ["e": ["i": i, "burst": true, "sentAt": Date().timeIntervalSince1970 * 1000]],
                    in: nil, in: .page) { _ in
                    remaining -= 1
                    if remaining == 0 { c.resume() }
                }
            }
        }
        let burstMs = (CACurrentMediaTime() - t0) * 1000
        let pageStats = try? await webView.callAsyncJavaScript("return window.__squurlPushStats()", arguments: [:], contentWorld: .page)
        return ["sequentialRoundTrip": stats(seq), "burstTotalMs": burstMs, "burstN": n, "page": pageStats ?? NSNull()]
    }

    func chromeCheck(_ args: [String: Any], done: @escaping ([String: Any]) -> Void) {
        var r: [String: Any] = [:]
        let w = controller.window
        r["styleMask"] = ["fullSizeContentView": w.styleMask.contains(.fullSizeContentView),
                          "titlebarAppearsTransparent": w.titlebarAppearsTransparent,
                          "titleHidden": w.titleVisibility == .hidden]
        r["trafficLightsInitial"] = controller.trafficLightFrames()
        // Probe the drag routing with points the page sent (in page coordinates).
        r["probes"] = (args["probes"] as? [[String: Any]] ?? []).map { p -> [String: Any] in
            let pt = CGPoint(x: p["x"] as? Double ?? 0, y: p["y"] as? Double ?? 0)
            return ["label": p["label"] ?? "", "x": pt.x, "y": pt.y, "drag": webView.isDragRegion(pt)]
        }
        // Resize and check the traffic lights stay put.
        var f = w.frame; f.size.width -= 120; f.size.height -= 80
        w.setFrame(f, display: true, animate: false)
        r["trafficLightsAfterResize"] = controller.trafficLightFrames()
        r["webViewDrawsBackground"] = webView.value(forKey: "drawsBackground") ?? NSNull()
        let cfg = WKSnapshotConfiguration()
        cfg.afterScreenUpdates = true
        webView.takeSnapshot(with: cfg) { [self] img, err in
            if let img, let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                r["snapshotAlphaAt"] = (args["alphaProbes"] as? [[String: Double]] ?? []).map { p in
                    ["x": p["x"]!, "y": p["y"]!, "alpha": alpha(cg, x: p["x"]! / Double(webView.bounds.width), y: p["y"]! / Double(webView.bounds.height))]
                }
            } else { r["snapshotError"] = "\(String(describing: err))" }
            // Window-level capture (shows vibrancy + traffic lights); needs screen-recording permission.
            if let outDir = opts.out?.deletingLastPathComponent() {
                let png = outDir.appendingPathComponent("chrome-window.png")
                let p = Process()
                p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
                p.arguments = ["-x", "-o", "-l", "\(w.windowNumber)", png.path]
                try? p.run(); p.waitUntilExit()
                r["screencaptureStatus"] = p.terminationStatus
                r["screencapturePNG"] = FileManager.default.fileExists(atPath: png.path) ? png.lastPathComponent : NSNull()
            }
            done(r)
        }
    }

    func alpha(_ cg: CGImage, x: Double, y: Double) -> Int {
        let px = min(cg.width - 1, max(0, Int(x * Double(cg.width)))), py = min(cg.height - 1, max(0, Int(y * Double(cg.height))))
        var buf = [UInt8](repeating: 0, count: 4)
        let ctx = CGContext(data: &buf, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: -px, y: -(cg.height - 1 - py), width: cg.width, height: cg.height))
        return Int(buf[3])
    }

    var finished = false
    func finish(_ payload: [String: Any]) {
        guard !finished else { return }
        finished = true
        var result = payload
        result["test"] = opts.test
        result["no60"] = opts.no60
        var load = [Double](repeating: 0, count: 3)
        getloadavg(&load, 3)
        result["native"] = nativeInfo.merging(["window": windowState(), "wallMs": (CACurrentMediaTime() - launchedAt) * 1000,
                                               "loadAvg": load, "cpus": ProcessInfo.processInfo.activeProcessorCount]) { a, _ in a }
        if opts.test == "media" || opts.test == "images" {
            result["mediaHandler"] = ["requests": media.requestCount, "bytes": media.bytesServed, "mainThreadMs": media.mainThreadMs, "log": media.log]
        }
        let data = (try? JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])) ?? Data("{}".utf8)
        if let out = opts.out { try? data.write(to: out) } else { FileHandle.standardOutput.write(data) }
        NSApp.terminate(nil)
    }
}

final class DisplayLinkTarget: NSObject {
    let seconds: Double
    let onTick: (() -> Void)?
    let done: ([Double]) -> Void
    var stamps: [Double] = []
    var link: CADisplayLink?
    init(seconds: Double, onTick: (() -> Void)? = nil, done: @escaping ([Double]) -> Void) {
        self.seconds = seconds; self.onTick = onTick; self.done = done
    }
    func start(on view: NSView) {
        let l = view.displayLink(target: self, selector: #selector(tick(_:)))
        l.preferredFrameRateRange = CAFrameRateRange(minimum: 120, maximum: 120, preferred: 120)
        l.add(to: .main, forMode: .common)
        link = l
    }
    @objc func tick(_ l: CADisplayLink) {
        stamps.append(l.timestamp)
        onTick?()
        if let first = stamps.first, l.timestamp - first >= seconds {
            l.invalidate(); link = nil; done(stamps)
        }
    }
}

func median(_ a: [Double]) -> Double { a.isEmpty ? 0 : a.sorted()[a.count / 2] }
func stats(_ a: [Double]) -> [String: Double] {
    let s = a.sorted()
    func pct(_ p: Double) -> Double { s.isEmpty ? 0 : s[min(s.count - 1, Int(Double(s.count) * p))] }
    return ["n": Double(s.count), "p50": pct(0.5), "p95": pct(0.95), "p99": pct(0.99), "max": s.last ?? 0, "mean": s.reduce(0, +) / Double(max(1, s.count))]
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
