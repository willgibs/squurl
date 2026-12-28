import CoreGraphics
import Foundation
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore

/// A Mac that the test plays: its clocks, the app in front, its windows, and when it was touched.
private final class PlayedMac: FrontApps {
    struct State {
        var now = Date(timeIntervalSince1970: 1_766_416_032)  // 22 December 2025, 15:07:12 GMT
        var steady: TimeInterval = 1000
        var windows: [Int32: [CGRect]] = [:]
        var displays = 1
        var idle: TimeInterval = 0
        var front: FrontApp?
        var came: (@Sendable (FrontApp?) -> Void)?
        var starts = 0
        var stops = 0
        /// The apps whose windows were asked for.
        var asked: [String] = []
    }
    let state = Mutex(State())

    func start(_ came: @escaping @Sendable (FrontApp?) -> Void) {
        let front: FrontApp? = state.withLock { s in
            s.came = came
            s.starts += 1
            return s.front
        }
        came(front)
    }

    func stop() {
        state.withLock { s in
            s.came = nil
            s.stops += 1
        }
    }

    func clocks() -> Clocks { state.withLock { Clocks(now: $0.now, steady: $0.steady) } }
    func idle() -> TimeInterval { state.withLock { $0.idle } }

    func surroundings(of app: FrontApp) -> Surroundings {
        state.withLock { s in
            s.asked.append(app.name)
            return Surroundings(windows: s.windows[app.process] ?? [], displays: s.displays)
        }
    }

    func bring(_ app: FrontApp?) {
        let came: (@Sendable (FrontApp?) -> Void)? = state.withLock { s in
            s.front = app
            return s.came
        }
        came?(app)
    }

    func pass(_ seconds: TimeInterval) {
        state.withLock { s in
            s.now += seconds
            s.steady += seconds
        }
    }
}

private let linear = FrontApp(name: "Linear", process: 11)
private let figma = FrontApp(name: "Figma", process: 12)
private let whole = CGRect(x: 0, y: 0, width: 1440, height: 900)

private func note(_ url: URL, _ name: String, _ value: Any) throws {
    let data = try PropertyListSerialization.data(
        fromPropertyList: value, format: .binary, options: 0)
    let failed = data.withUnsafeBytes {
        setxattr(url.path, "com.apple.metadata:" + name, $0.baseAddress, $0.count, 0, 0)
    }
    try #require(failed == 0)
}

private func fileName(_ time: Date, _ format: String = "HH.mm.ss") -> String {
    let words = DateFormatter()
    words.locale = Locale(identifier: "en_US_POSIX")
    words.timeZone = .current
    words.dateFormat = "'Screenshot' yyyy-MM-dd 'at' \(format)"
    return words.string(from: time) + ".png"
}

/// A file as the Mac's screenshot tool leaves it: no real one is ever taken.
@discardableResult
private func shot(
    _ folder: URL, at time: Date, format: String = "HH.mm.ss", kind: String? = nil,
    rect: CGRect? = nil, color: UInt32 = 0x112233
) throws -> URL {
    let url = folder.appending(path: fileName(time, format))
    try Pictures.png(bands: [(color, 1)]).write(to: url)
    try note(url, "kMDItemIsScreenCapture", true)
    if let kind { try note(url, "kMDItemScreenCaptureType", kind) }
    if let rect {
        try note(
            url, "kMDItemScreenCaptureGlobalRect",
            [rect.minX, rect.minY, rect.width, rect.height].map(Double.init))
    }
    return url
}

@Suite struct FrontAppsTests {
    private let mac = PlayedMac()
    private let dir: TempDir

    init() throws { dir = try TempDir() }

    private var now: Date { mac.clocks().now }

    /// A memory that has listened for a minute, with `app` in front since it began.
    private func memory(_ app: FrontApp? = linear) -> FrontAppMemory {
        mac.bring(app)
        let memory = FrontAppMemory(mac)
        memory.listen(true)
        mac.pass(60)
        return memory
    }

    @Test("the app in front when it was taken is named, not the one in front when the file comes")
    func namesTheAppOfThatSecond() throws {
        let memory = memory()
        let taken = now
        mac.pass(4)
        mac.bring(figma)
        mac.pass(3)
        let file = try shot(dir.url, at: taken)
        #expect(memory.name(of: file.path) == "Linear")
        #expect(mac.state.withLock { $0.asked } == [], "no window is asked for without a reason")
    }

    @Test("around the change from one app to another there is no name")
    func noneAroundAChange() throws {
        let memory = memory()
        let change = now
        mac.bring(figma)
        mac.pass(10)
        func name(_ after: TimeInterval) throws -> String? {
            memory.name(of: try shot(dir.url, at: change + after).path)
        }
        #expect(try name(-3) == "Linear")
        #expect(try name(-1) == nil)
        #expect(try name(0) == nil)
        #expect(try name(2) == "Figma")
    }

    @Test("what is never named leaves a screenshot without a name")
    func theUnnamed() throws {
        let memory = memory(nil)
        let taken = now
        mac.pass(4)
        mac.bring(linear)
        mac.pass(4)
        #expect(memory.name(of: try shot(dir.url, at: taken).path) == nil)
    }

    @Test("before it began to listen, and more than five minutes ago, there is no name")
    func onlyTheLastMinutes() throws {
        let memory = memory()
        #expect(memory.name(of: try shot(dir.url, at: now - 61).path) == nil)
        let taken = now
        mac.pass(290)
        let file = try shot(dir.url, at: taken)
        #expect(memory.name(of: file.path) == "Linear")
        mac.pass(20)
        #expect(memory.name(of: file.path) == nil)
    }

    @Test("a time to come has no name")
    func notYet() throws {
        #expect(memory().name(of: try shot(dir.url, at: now + 30).path) == nil)
    }

    @Test("no more than five minutes and the app in front are remembered")
    func forgets() {
        let memory = memory()
        for n in 0..<10 {
            mac.bring(n.isMultiple(of: 2) ? figma : linear)
            mac.pass(60)
        }
        #expect(memory.count == 6)
        mac.pass(600)
        memory.dropOld()
        #expect(memory.count == 1)
        memory.listen(false)
        #expect(memory.count == 0)
        #expect(mac.state.withLock { $0.stops } == 1)
    }

    @Test("news from before a stop is not taken for news after it")
    func newsOfAnEarlierStart() {
        let memory = memory()
        let old = mac.state.withLock { $0.came }
        memory.listen(false)
        old?(figma)
        #expect(memory.count == 0)
        memory.listen(true)
        old?(figma)
        #expect(memory.count == 1)
    }

    @Test("after somebody set the clock there is no name for what was taken before")
    func aClockThatWasSet() throws {
        let memory = memory()
        let taken = now
        mac.pass(5)
        mac.state.withLock { $0.now += 40 }
        #expect(memory.name(of: try shot(dir.url, at: taken).path) == nil)
        mac.bring(figma)
        mac.pass(20)
        #expect(memory.name(of: try shot(dir.url, at: now - 10).path) == "Figma")
    }

    @Test("a name on a twelve-hour clock is read, with its word and without")
    func twelveHours() throws {
        let memory = memory()
        let taken = now
        mac.pass(5)
        #expect(memory.name(of: try shot(dir.url, at: taken, format: "h.mm.ss a").path) == "Linear")
        #expect(memory.name(of: try shot(dir.url, at: taken, format: "h.mm.ss").path) == "Linear")
    }

    @Test("only a file this Mac's own tool made here has a name")
    func onlyItsOwn() throws {
        let memory = memory()
        let taken = now
        mac.pass(5)
        let plain = dir.url.appending(path: fileName(taken))
        try Pictures.png(bands: [(1, 1)]).write(to: plain)
        #expect(memory.name(of: plain.path) == nil, "not made by the tool")
        let sent = try shot(dir.url, at: taken)
        #expect(memory.name(of: sent.path) == "Linear")
        #expect(setxattr(sent.path, "com.apple.quarantine", "0081", 4, 0, 0) == 0)
        #expect(memory.name(of: sent.path) == nil, "sent from another Mac")
        let renamed = dir.url.appending(path: "Onboarding.png")
        try FileManager.default.moveItem(at: try shot(dir.url, at: taken + 1), to: renamed)
        #expect(memory.name(of: renamed.path) == nil, "its name says no time")
    }

    @Test("one that comes while nobody is at this Mac was taken on another")
    func anotherMac() throws {
        let memory = memory()
        let taken = now
        mac.pass(8)
        let file = try shot(dir.url, at: taken)
        mac.state.withLock { $0.idle = 60 }
        #expect(memory.name(of: file.path) == nil)
        mac.state.withLock { $0.idle = 18 }
        #expect(memory.name(of: file.path) == "Linear", "the ten seconds of the Mac's own timer")
    }

    @Test("a window is of the app in front only if that app has one of its size there")
    func aWindow() throws {
        let memory = memory()
        let taken = now
        mac.pass(5)
        let left = CGRect(x: 0, y: 33, width: 720, height: 867)
        let right = CGRect(x: 720, y: 33, width: 720, height: 867)
        mac.state.withLock { $0.windows = [11: [left], 12: [right]] }
        func name(_ rect: CGRect?) throws -> String? {
            memory.name(of: try shot(dir.url, at: taken, kind: "window", rect: rect).path)
        }
        #expect(try name(left) == "Linear")
        #expect(
            try name(left.offsetBy(dx: 0, dy: -33)) == "Linear", "from whichever edge it counts")
        #expect(try name(right) == nil, "the other half of the screen")
        #expect(try name(CGRect(x: 0, y: 33, width: 700, height: 500)) == nil)
        try FileManager.default.removeItem(at: dir.url.appending(path: fileName(taken)))
        #expect(try name(nil) == nil, "the file does not say how large it was")
        #expect(mac.state.withLock { Set($0.asked) } == ["Linear"], "nobody else's are asked for")
    }

    @Test("a whole screen is of the app in front, with several only if the app is on that one")
    func aWholeScreen() throws {
        let memory = memory()
        let taken = now
        mac.pass(5)
        let second = whole.offsetBy(dx: 1440, dy: 0)
        mac.state.withLock { $0.windows = [11: [CGRect(x: 200, y: 100, width: 900, height: 700)]] }
        func name(_ rect: CGRect?) throws -> String? {
            memory.name(of: try shot(dir.url, at: taken, kind: "display", rect: rect).path)
        }
        #expect(try name(nil) == "Linear")
        mac.state.withLock { $0.displays = 2 }
        #expect(try name(nil) == nil)
        #expect(try name(whole) == "Linear")
        #expect(try name(second) == nil)
    }

    @Test("a part of the screen, and a kind that is not known, are of the app in front")
    func aSelection() throws {
        let memory = memory()
        let taken = now
        mac.pass(5)
        for kind in ["selection", "something new"] {
            let file = try shot(dir.url, at: taken, kind: kind, rect: whole)
            #expect(memory.name(of: file.path) == "Linear", "\(kind)")
        }
    }

    /// Through the real watcher, the real core and a real library.
    @Test("what comes into a watched folder carries the name, is found by it and is a run")
    func theWholeWay() async throws {
        let h = try Harness()
        let drop = dir.url.appending(path: "Drop", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: drop, withIntermediateDirectories: true)
        let place = drop.resolvingSymlinksInPath().path(percentEncoded: false)
        var c = FolderWatcher.Configuration(
            stateFile: h.dir.url.appending(path: "watch-state.json"))
        c.watch = false
        c.now = { [mac] in mac.clocks().now }
        c.frontApps = mac
        let watcher = FolderWatcher(core: h.core, configuration: c, arrived: { _ in })
        mac.bring(linear)
        await watcher.watch([])
        #expect(mac.state.withLock { $0.starts } == 0, "nothing is listened to without a folder")
        let client = InboxClient(id: .generate(), name: "Drop", kind: .phone, scopes: [.add])
        await watcher.watch([
            FolderWatcher.Folder(
                id: "wf_01JD3R5V8Q2W6Y9Z0A1B2C3D4E", path: place, trash: false, client: client)
        ])
        mac.pass(60)
        for color: UInt32 in [0x112233, 0x334455] {
            try shot(drop, at: now, color: color)
            mac.pass(60)
        }
        mac.bring(figma)
        mac.pass(10)
        try shot(drop, at: now, color: 0x556677)
        try Pictures.png(bands: [(0x778899, 1)]).write(to: drop.appending(path: "Poster.png"))
        await watcher.scan()
        mac.pass(3)
        await watcher.scan()

        let session = try await h.session()
        func total(_ words: String) async throws -> Int? {
            try await session.send("items.query", ["filter": ["text": words]]).result["total"]
                as? Int
        }
        #expect(try await session.send("items.query", [:]).result["total"] as? Int == 4)
        #expect(try await total("Linear") == 2)
        #expect(try await total("Figma") == 1)
        let runs = try await session.send("items.runs", [:]).result["runs"] as? [[String: Any]]
        #expect(runs?.map { $0["app"] as? String } == ["Linear"])
        #expect((runs?.first?["rows"] as? [Any])?.count == 2)

        await watcher.watch([])
        #expect(mac.state.withLock { $0.stops } == 1)
        await watcher.stop()
    }
}
