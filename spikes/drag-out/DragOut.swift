// Spike DO0: a page's pointer drag that becomes a native file drag at the window's edge
// (candidate B). A tiny AppKit app with a WKWebView whose drag source copies the shell's
// `shell.beginFileDrag` (native/Sources/SquurlShell/Native/NativeCommands.swift) and whose
// mouse bookkeeping copies ShellWebView.swift. Every event, page and native, goes to one log
// on the native clock (systemUptime, ms).
//
//   drag-out <page.html> <tmp folder> --scripted <runs>   no window shown, no focus taken
//   drag-out <page.html> <tmp folder> --scripted 1 --card 2   drags the third card (600 saves)
//   drag-out <page.html> <tmp folder> --hand              a window, for the hand check
//
// Scripted runs feed synthesized NSEvents to the view in process (no CGEvent posting, so no
// Accessibility permission) and stand in for the held button (`NSEvent.pressedMouseButtons`,
// the real mouse) with a flag. Scripted mode NEVER begins a drag session: a session belongs to
// the whole Mac and follows the person's real pointer over every app (8 December). It logs the
// session it would begin and answers `none`. Only `--hand`, run by a person, begins one.
import AppKit
import WebKit

let args = CommandLine.arguments
let page = URL(fileURLWithPath: args[1])
let tmp = URL(fileURLWithPath: args[2])
let scripted = args.contains("--scripted")
// A window is shown only when `--hand` is asked for: any other call is scripted or refused.
guard scripted != args.contains("--hand") else {
  FileHandle.standardError.write("drag-out: give exactly one of --scripted <runs> or --hand\n".data(using: .utf8)!)
  exit(2)
}
let runs = scripted ? Int(args[args.firstIndex(of: "--scripted")! + 1]) ?? 10 : 0
let card = args.firstIndex(of: "--card").map { Int(args[$0 + 1]) ?? 0 } ?? 0
let logURL = tmp.appending(path: "events.log")
FileManager.default.createFile(atPath: logURL.path, contents: nil)
let logFile = try! FileHandle(forWritingTo: logURL)
func now() -> Double { ProcessInfo.processInfo.systemUptime * 1000 }
func log(_ who: String, _ line: String) {
  logFile.write(String(format: "%.2f %@ %@\n", now(), who, line).data(using: .utf8)!)
}

// Three small files stand in for saves' originals (made here, never committed).
let filesDir = tmp.appending(path: "files")
try? FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
let files: [URL] = (1...3).map { i in
  let url = filesDir.appending(path: "save-\(i).png")
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: 8, pixelsHigh: 8, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.setColor(NSColor(calibratedHue: CGFloat(i) / 4, saturation: 0.5, brightness: 0.8, alpha: 1),
               atX: 0, y: 0)
  try! rep.representation(using: .png, properties: [:])!.write(to: url)
  return url
}

final class ProbeWebView: WKWebView, NSDraggingSource {
  var lastMouseDown: NSEvent?
  var lastMouseDragged: NSEvent?
  var scriptedButton = false
  var dragActive = false
  var dragEnded: ((NSDragOperation) -> Void)?
  var crossLogged = false

  var buttonHeld: Bool { scripted ? scriptedButton : NSEvent.pressedMouseButtons & 1 == 1 }

  override func mouseDown(with event: NSEvent) {
    lastMouseDown = event
    lastMouseDragged = nil
    crossLogged = false
    super.mouseDown(with: event)
  }
  override func mouseDragged(with event: NSEvent) {
    lastMouseDragged = event
    let p = convert(event.locationInWindow, from: nil)
    if !crossLogged && !bounds.contains(p) {
      crossLogged = true
      log("native", "first-dragged-outside x=\(Int(p.x)) eventAge=\(String(format: "%.2f", now() - event.timestamp * 1000))")
    }
    super.mouseDragged(with: event)
  }
  override func mouseUp(with event: NSEvent) {
    log("native", "mouseUp")
    super.mouseUp(with: event)
  }

  // Every session, ours or one WebKit starts itself, passes here: a scripted run never begins one.
  override func beginDraggingSession(
    with items: [NSDraggingItem], event: NSEvent, source: any NSDraggingSource
  ) -> NSDraggingSession {
    if scripted {
      log("native", "REFUSED a drag session in scripted mode")
      try? logFile.synchronize()
      exit(3)
    }
    return super.beginDraggingSession(with: items, event: event, source: source)
  }

  // The shell's beginFileDrag, its guards in the same order.
  func beginFileDrag(count: Int) async -> String {
    log("native", "beginFileDrag count=\(count) dragActive=\(dragActive)")
    guard !dragActive else { return "busy" }
    guard let event = lastMouseDragged ?? lastMouseDown,
      ProcessInfo.processInfo.systemUptime - event.timestamp < 2, buttonHeld
    else { return "unavailable" }
    guard count >= 1, count <= 500 else { return "badRequest" }
    dragActive = true
    defer { dragActive = false }
    let chosen = (0..<count).map { files[$0 % files.count] }
    guard buttonHeld else { return "none" }
    let start = convert(event.locationInWindow, from: nil)
    let items = chosen.enumerated().map { index, url in
      let item = NSDraggingItem(pasteboardWriter: url.absoluteURL as NSURL)
      let icon = NSWorkspace.shared.icon(forFile: url.path)
      icon.size = NSSize(width: 64, height: 64)
      let offset = CGFloat(min(index, 5) * 6)
      item.setDraggingFrame(
        NSRect(x: start.x - 32 + offset, y: start.y - 32 - offset, width: 64, height: 64),
        contents: icon)
      return item
    }
    if scripted {
      log("native", "would-begin-session items=\(items.count) eventAge=\(String(format: "%.2f", now() - event.timestamp * 1000))")
      return "none"
    }
    let operation = await withCheckedContinuation { continuation in
      dragEnded = { continuation.resume(returning: $0) }
      log("native", "beginDraggingSession eventAge=\(String(format: "%.2f", now() - event.timestamp * 1000))")
      let session = beginDraggingSession(with: items, event: event, source: self)
      session.animatesToStartingPositionsOnCancelOrFail = true
      session.draggingFormation = .pile
      log("native", "beginDraggingSession returned")
    }
    return operation.isEmpty ? "none" : "copy"
  }

  func draggingSession(_ s: NSDraggingSession, sourceOperationMaskFor c: NSDraggingContext)
    -> NSDragOperation
  { c == .outsideApplication ? .copy : [.copy, .generic] }
  func draggingSession(_ s: NSDraggingSession, willBeginAt p: NSPoint) {
    log("native", "session-willBegin screen=\(Int(p.x)),\(Int(p.y))")
  }
  func draggingSession(_ s: NSDraggingSession, endedAt p: NSPoint, operation: NSDragOperation) {
    log("native", "session-ended operation=\(operation.rawValue)")
    let done = dragEnded
    dragEnded = nil
    done?(operation)
  }
  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
    log("native", "draggingEntered ownSource=\(sender.draggingSource as AnyObject? === self)")
    return super.draggingEntered(sender)
  }
  override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
    log("native", "performDragOperation ownSource=\(sender.draggingSource as AnyObject? === self)")
    return super.performDragOperation(sender)
  }
}

final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
  weak var view: ProbeWebView?
  func userContentController(
    _ c: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    let body = message.body as? [String: Any] ?? [:]
    if message.name == "log" {
      log("page", "\(body["type"] ?? "") \(body["info"] ?? "")")
      replyHandler(nil, nil)
      return
    }
    let count = body["count"] as? Int ?? 0
    Task { @MainActor in replyHandler(await self.view?.beginFileDrag(count: count), nil) }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(scripted ? .prohibited : .regular)
let config = WKWebViewConfiguration()
let bridge = Bridge()
config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "shell")
config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "log")
let frame = NSRect(x: 200, y: 200, width: 720, height: 480)
let win = NSWindow(contentRect: frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
let web = ProbeWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: config)
bridge.view = web
win.contentView = web
win.title = "Drag-out probe"
web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())

// Scripted: press the first card, move 12 px every 8 ms past the right edge, hold for 1.5 s,
// release; ten runs. The page's own drag must start, cross, and call beginFileDrag itself.
@MainActor func post(_ type: NSEvent.EventType, _ p: NSPoint) {
  let e = NSEvent.mouseEvent(
    with: type, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
    windowNumber: win.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
  // Straight to the view: an unordered window's sendEvent delivers no mouse event (measured).
  switch type {
  case .leftMouseDown: web.mouseDown(with: e)
  case .leftMouseDragged: web.mouseDragged(with: e)
  default: web.mouseUp(with: e)
  }
}
@MainActor func run(_ i: Int) async {
  log("native", "run \(i) start")
  let c = try? await web.evaluateJavaScript("cardCenter(\(card))") as? [Double]
  guard let c else { log("native", "no card"); return }
  let viewPoint = web.isFlipped ? NSPoint(x: c[0], y: c[1]) : NSPoint(x: c[0], y: web.bounds.height - c[1])
  var p = web.convert(viewPoint, to: nil)
  web.scriptedButton = true
  post(.leftMouseDown, p)
  while p.x < frame.width + 60 {
    try? await Task.sleep(for: .milliseconds(8))
    p.x += 12
    post(.leftMouseDragged, p)
  }
  try? await Task.sleep(for: .milliseconds(1500))
  web.scriptedButton = false
  post(.leftMouseUp, p)
  try? await Task.sleep(for: .milliseconds(500))
  log("native", "run \(i) end")
}

final class Nav: NSObject, WKNavigationDelegate {
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    log("native", "page loaded")
    guard scripted else { return }
    Task { @MainActor in
      for i in 1...runs { await run(i) }
      try? logFile.synchronize()
      exit(0)
    }
  }
}
let nav = Nav()
web.navigationDelegate = nav
if !scripted {
  win.makeKeyAndOrderFront(nil)
  app.activate()
  print("drop folder: \(tmp.appending(path: "drop-here").path)")
}
app.run()
