// Runs a page in a real WKWebView (the system WebKit, i.e. Safari 26 on macOS 26)
// in a transparent, click-through window, evaluates an async JS body, prints the
// result, and optionally snapshots a rect and counts its colours.
//
//   swift native/wkprobe.swift <url> <js-async-body> [x,y,w,h]
//
// The window is fully transparent and ignores the mouse; nothing takes focus.
import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 3, let url = URL(string: args[1]) else {
  FileHandle.standardError.write("usage: wkprobe <url> <js> [x,y,w,h]\n".data(using: .utf8)!)
  exit(2)
}
// "file:path.js" reads the body from a file ("@" would be eaten by the swift driver as a response file).
let body = args[2].hasPrefix("file:") ? (try! String(contentsOfFile: String(args[2].dropFirst(5)), encoding: .utf8)) : args[2]
let rect: CGRect? = args.count > 3 ? {
  let p = args[3].split(separator: ",").compactMap { Double($0) }
  return p.count == 4 ? CGRect(x: p[0], y: p[1], width: p[2], height: p[3]) : nil
}() : nil

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let screen = NSScreen.main!
let frame = NSRect(x: screen.frame.minX, y: screen.frame.minY, width: 1440, height: 900)
let win = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
win.alphaValue = 0
win.ignoresMouseEvents = true
win.isReleasedWhenClosed = false
let web = WKWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: WKWebViewConfiguration())
win.contentView = web
win.orderFrontRegardless()

func countColours(_ image: NSImage, in r: CGRect) -> String {
  guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return "no image" }
  let scale = CGFloat(cg.width) / image.size.width
  let crop = CGRect(x: r.minX * scale, y: r.minY * scale, width: r.width * scale, height: r.height * scale).integral
  guard let c = cg.cropping(to: crop) else { return "crop failed" }
  let w = c.width, h = c.height
  var px = [UInt8](repeating: 0, count: w * h * 4)
  let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.draw(c, in: CGRect(x: 0, y: 0, width: w, height: h))
  var counts: [UInt32: Int] = [:]
  for i in stride(from: 0, to: px.count, by: 4) {
    counts[(UInt32(px[i]) << 16) | (UInt32(px[i + 1]) << 8) | UInt32(px[i + 2]), default: 0] += 1
  }
  let top = counts.sorted { $0.value > $1.value }.prefix(4).map { String(format: "#%06x:%d", $0.key, $0.value) }
  return "scale=\(scale) colours=\(counts.count) top=\(top.joined(separator: " "))"
}

final class Driver: NSObject, WKNavigationDelegate {
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    Task { @MainActor in
      do {
        let result = try await webView.callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page)
        let text = result.map { "\($0)" } ?? "undefined"
        print(text)
        // "auto": take the rect from the result's {"rect":{"x","y","w","h"}}.
        var target = rect
        if args.count > 3, args[3] == "auto", let data = text.data(using: .utf8),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let r = obj["rect"] as? [String: Double] {
          target = CGRect(x: r["x"] ?? 0, y: r["y"] ?? 0, width: r["w"] ?? 0, height: r["h"] ?? 0)
        }
        if let r = target {
          let image = try await webView.takeSnapshot(configuration: nil)
          print(countColours(image, in: r))
        }
      } catch {
        print("ERROR \(error)")
      }
      exit(0)
    }
  }
}
let driver = Driver()
web.navigationDelegate = driver
web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + 120) { print("TIMEOUT"); exit(3) }
app.run()
