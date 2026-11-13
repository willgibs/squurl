import Foundation
import QuartzCore
import UniformTypeIdentifiers
import WebKit

/// Tracks live scheme tasks so we never call didReceive/didFinish after WebKit called stop
/// (doing so raises an Objective-C exception and crashes the app).
final class TaskRegistry {
    private var live = Set<ObjectIdentifier>()
    func start(_ t: WKURLSchemeTask) { live.insert(ObjectIdentifier(t)) }
    func stop(_ t: WKURLSchemeTask) { live.remove(ObjectIdentifier(t)) }
    func isLive(_ t: WKURLSchemeTask) -> Bool { live.contains(ObjectIdentifier(t)) }
}

func mimeType(for url: URL) -> String {
    if let t = UTType(filenameExtension: url.pathExtension), let m = t.preferredMIMEType { return m }
    switch url.pathExtension.lowercased() {
    case "js", "mjs": return "text/javascript"
    case "heic": return "image/heic"
    default: return "application/octet-stream"
    }
}

/// `squurl-app://app/<path>` serves a local folder as the page origin.
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    let root: URL
    /// Adds COOP/COEP so the page is cross-origin isolated (finer timers, SharedArrayBuffer).
    var crossOriginIsolated = false
    init(root: URL) { self.root = root.standardizedFileURL }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        var path = url.path
        if path.isEmpty || path == "/" { path = "/index.html" }
        let file = root.appendingPathComponent(path).standardizedFileURL
        // Refuse path traversal outside the root.
        guard file.path.hasPrefix(root.path), let data = try? Data(contentsOf: file) else {
            let r = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!
            task.didReceive(r); task.didFinish(); return
        }
        var headers = [
            "Content-Type": mimeType(for: file),
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-store",
        ]
        if crossOriginIsolated {
            headers["Cross-Origin-Opener-Policy"] = "same-origin"
            headers["Cross-Origin-Embedder-Policy"] = "require-corp"
        }
        let r = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(r); task.didReceive(data); task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// `squurl-media://media/<relative path>` serves files from a root with HTTP Range support.
/// File IO happens off the main thread; WebKit callbacks are delivered on the main thread.
final class MediaSchemeHandler: NSObject, WKURLSchemeHandler {
    let root: URL
    let registry = TaskRegistry()
    let io = DispatchQueue(label: "squurl.media.io", qos: .userInitiated, attributes: .concurrent)
    var log: [[String: Any]] = []
    var requestCount = 0
    var bytesServed = 0
    /// Time spent on the main thread inside WebKit task callbacks.
    var mainThreadMs = 0.0
    var logRanges = true
    static let chunk = 512 * 1024

    init(root: URL) { self.root = root.standardizedFileURL }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        registry.start(task)
        requestCount += 1
        guard let url = task.request.url else { return }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        let rangeHeader = task.request.value(forHTTPHeaderField: "Range")
        let origin = task.request.value(forHTTPHeaderField: "Origin")
        if logRanges, rangeHeader != nil || url.pathExtension == "mp4" {
            log.append(["path": url.path, "range": rangeHeader ?? NSNull(), "origin": origin ?? NSNull()])
        }
        io.async { [self] in
            guard file.path.hasPrefix(root.path), let fh = try? FileHandle(forReadingFrom: file),
                  let size = try? fh.seekToEnd() else {
                DispatchQueue.main.async {
                    guard self.registry.isLive(task) else { return }
                    let r = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!
                    task.didReceive(r); task.didFinish(); self.registry.stop(task)
                }
                return
            }
            let total = Int(size)
            var start = 0, end = total - 1, status = 200
            if let rh = rangeHeader, let parsed = Self.parseRange(rh, total: total) {
                (start, end) = parsed; status = 206
            } else if rangeHeader != nil {
                let r = HTTPURLResponse(url: url, statusCode: 416, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Range": "bytes */\(total)"])!
                DispatchQueue.main.async {
                    guard self.registry.isLive(task) else { return }
                    task.didReceive(r); task.didFinish(); self.registry.stop(task)
                }
                return
            }
            let length = end - start + 1
            var headers: [String: String] = [
                "Content-Type": mimeType(for: file),
                "Content-Length": "\(length)",
                "Accept-Ranges": "bytes",
                "Access-Control-Allow-Origin": "*",
                "Cross-Origin-Resource-Policy": "cross-origin",
                "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
                "Cache-Control": "max-age=31536000, immutable",
            ]
            if status == 206 { headers["Content-Range"] = "bytes \(start)-\(end)/\(total)" }
            let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
            DispatchQueue.main.async {
                guard self.registry.isLive(task) else { return }
                let t0 = CACurrentMediaTime()
                task.didReceive(response)
                self.mainThreadMs += (CACurrentMediaTime() - t0) * 1000
            }
            try? fh.seek(toOffset: UInt64(start))
            var remaining = length
            while remaining > 0 {
                let n = min(Self.chunk, remaining)
                guard let data = try? fh.read(upToCount: n), !data.isEmpty else { break }
                remaining -= data.count
                let done = remaining <= 0
                DispatchQueue.main.async {
                    guard self.registry.isLive(task) else { return }
                    let t0 = CACurrentMediaTime()
                    task.didReceive(data)
                    self.bytesServed += data.count
                    if done { task.didFinish(); self.registry.stop(task) }
                    self.mainThreadMs += (CACurrentMediaTime() - t0) * 1000
                }
            }
            try? fh.close()
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { registry.stop(task) }

    /// Supports `bytes=a-b`, `bytes=a-` and `bytes=-n` (single range only).
    static func parseRange(_ header: String, total: Int) -> (Int, Int)? {
        guard header.hasPrefix("bytes="), total > 0 else { return nil }
        let spec = header.dropFirst(6).split(separator: ",").first.map(String.init) ?? ""
        let parts = spec.split(separator: "-", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count == 2 else { return nil }
        if parts[0].isEmpty, let n = Int(parts[1]), n > 0 { return (max(0, total - n), total - 1) }
        guard let s = Int(parts[0]), s < total else { return nil }
        let e = Int(parts[1]).map { min($0, total - 1) } ?? (total - 1)
        return e >= s ? (s, e) : nil
    }
}
