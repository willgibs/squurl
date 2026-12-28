import CoreGraphics
import Foundation
import Synchronization

/// An app that was in front.
public struct FrontApp: Sendable, Hashable {
    /// As the Mac calls it, in the person's language.
    public var name: String
    public var process: Int32

    public init(name: String, process: Int32) {
        self.name = name
        self.process = process
    }
}

/// What this Mac says of the app in front, and the clocks that say when. A test plays all of it.
public protocol FrontApps: Sendable {
    /// Calls `came` with the app that is in front now, and with each that comes there after it, until
    /// `stop()`. Nil is one that is never named: Squurl itself, the lock screen, the login window.
    func start(_ came: @escaping @Sendable (FrontApp?) -> Void)
    func stop()
    func clocks() -> Clocks
    /// Asked once, as a screenshot is added, and only for a kind that needs it.
    func surroundings(of app: FrontApp) -> Surroundings
    /// How long nobody has touched this Mac, in seconds.
    func idle() -> TimeInterval
}

public struct Clocks: Sendable {
    public var now: Date
    /// Seconds of a clock that nobody sets, which also runs while the Mac sleeps.
    public var steady: TimeInterval

    public init(now: Date, steady: TimeInterval) {
        self.now = now
        self.steady = steady
    }

    /// This Mac's.
    public static var system: Clocks {
        Clocks(
            now: Date(), steady: TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9)
    }
}

public struct Surroundings: Sendable {
    /// Where the app's ordinary windows lie that can be seen now, in points. Never what they say.
    public var windows: [CGRect]
    public var displays: Int

    public init(windows: [CGRect], displays: Int) {
        self.windows = windows
        self.displays = displays
    }
}

/// Which app was in front in the last few minutes, so that a screenshot can carry the name of the app
/// it shows. The Mac writes the file seconds after the press, when another app may be in front, so the
/// app is found by the second in the file's name. All of this is in memory only, for as long as
/// folders are watched, and what is older than `span` is dropped.
///
/// A wrong name is worse than none: whatever leaves a doubt gives none.
final class FrontAppMemory: Sendable {
    /// How far back it remembers, in seconds.
    static let span: TimeInterval = 300
    /// One app has to be in front from this long before the second in the name,
    static let before: TimeInterval = 1
    /// until this long after that second began: the news of another app comes a moment late.
    static let after: TimeInterval = 1.5
    /// How long before the second in the name this Mac may have been touched last. The Mac's own timer
    /// for screenshots waits ten seconds at most.
    static let untouched: TimeInterval = 15

    private struct Entry {
        var app: FrontApp?
        var from: Clocks
    }

    private struct State {
        /// The oldest first; each was in front until the next came.
        var entries: [Entry] = []
        var isOn = false
        /// Counts the starts, so that news from before a stop is not taken for news after it.
        var turn = 0
        var dropping: Task<Void, Never>?
    }

    private let source: any FrontApps
    private let state = Mutex(State())

    init(_ source: any FrontApps) { self.source = source }

    deinit {
        // Only what it started itself: another may listen to the source by now.
        let isOn: Bool = state.withLock { s in
            s.dropping?.cancel()
            return s.isOn
        }
        if isOn { source.stop() }
    }

    func listen(_ on: Bool) {
        let turn: Int? = state.withLock { s in
            guard s.isOn != on else { return nil }
            s.isOn = on
            s.turn += 1
            s.entries = []
            s.dropping?.cancel()
            s.dropping = nil
            return s.turn
        }
        guard let turn else { return }
        if on {
            source.start { [weak self] app in self?.came(app, in: turn) }
        } else {
            source.stop()
        }
    }

    private func came(_ app: FrontApp?, in turn: Int) {
        let now = source.clocks()
        let later = Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.span))
            if !Task.isCancelled { self?.dropOld() }
        }
        state.withLock { s in
            guard s.isOn, s.turn == turn else { return later.cancel() }
            s.dropping?.cancel()
            s.dropping = later
            if let last = s.entries.last, Self.wasSet(from: last.from, to: now) { s.entries = [] }
            if s.entries.isEmpty || s.entries.last?.app != app {
                s.entries.append(Entry(app: app, from: now))
            }
            Self.drop(&s.entries, before: now.now - Self.span)
        }
    }

    /// Drops what is older than `span`, all but the app in front.
    func dropOld() {
        let now = source.clocks()
        state.withLock { Self.drop(&$0.entries, before: now.now - Self.span) }
    }

    /// How many are remembered.
    var count: Int { state.withLock { $0.entries.count } }

    private static func drop(_ entries: inout [Entry], before: Date) {
        while entries.count > 1, entries[1].from.now <= before { entries.removeFirst() }
    }

    /// Whether somebody set the clock in between. It may drift a little against the steady one.
    private static func wasSet(from: Clocks, to: Clocks) -> Bool {
        let passed = to.steady - from.steady
        return abs(to.now.timeIntervalSince(from.now) - passed) > 1 + passed / 5000
    }

    /// The name of the app that a screenshot at `path` shows, or nil: the file is none this Mac has
    /// just made, or it is not certain.
    func name(of path: String, in zone: TimeZone = .current) -> String? {
        guard let capture = ScreenCapture(path),
            let read = Runs.reading((path as NSString).lastPathComponent)
        else { return nil }
        let clocks = source.clocks()
        // The name says no more than the clock on the wall, and may leave open which half of the day.
        let times = read.possible.compactMap { Self.moment($0, in: zone) }.filter {
            $0 - Self.before >= clocks.now - Self.span && $0 + Self.after <= clocks.now
        }
        guard times.count == 1, let time = times.first, let app = app(at: time, clocks) else {
            return nil
        }
        // The Desktop may be one with that of the person's other Mac (iCloud Drive), and the screenshot
        // from there: then nobody touched this one.
        guard clocks.now - source.idle() >= time - Self.untouched else { return nil }
        guard capture.shows(app, source) else { return nil }
        let name = app.name.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty || name.utf16.count > 100 ? nil : name
    }

    /// The one app in front around the second that began at `time`.
    private func app(at time: Date, _ now: Clocks) -> FrontApp? {
        state.withLock { s in
            guard let last = s.entries.last, !Self.wasSet(from: last.from, to: now),
                let index = s.entries.lastIndex(where: { $0.from.now <= time - Self.before })
            else { return nil }
            let next = index + 1
            guard next == s.entries.count || s.entries[next].from.now >= time + Self.after else {
                return nil
            }
            return s.entries[index].app
        }
    }

    /// When the clock on the wall showed `wall` in this zone. Of an hour that comes twice, the first.
    private static func moment(_ wall: Int, in zone: TimeZone) -> Date? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let parts = calendar.dateComponents(
            [.year, .month, .day, .hour, .minute, .second],
            from: Date(timeIntervalSince1970: TimeInterval(wall)))
        calendar.timeZone = zone
        return calendar.date(from: parts)
    }
}

/// What the Mac's own screenshot tool notes on the file it writes.
struct ScreenCapture {
    /// "display", "window" or "selection"; nil where the file does not say.
    var kind: String?
    /// What of the screens it shows, in points.
    var rect: CGRect?

    /// Nil for any other file, and for one that came from elsewhere.
    init?(_ path: String) {
        guard Self.value(path, "kMDItemIsScreenCapture") as? Bool == true,
            getxattr(path, "com.apple.quarantine", nil, 0, 0, XATTR_NOFOLLOW) < 0
        else { return nil }
        kind = Self.value(path, "kMDItemScreenCaptureType") as? String
        if let sides = Self.value(path, "kMDItemScreenCaptureGlobalRect") as? [Double],
            sides.count == 4, sides.allSatisfy(\.isFinite)
        {
            rect = CGRect(x: sides[0], y: sides[1], width: sides[2], height: sides[3])
        }
    }

    private static func value(_ path: String, _ name: String) -> Any? {
        var bytes = [UInt8](repeating: 0, count: 4096)
        let count = getxattr(
            path, "com.apple.metadata:" + name, &bytes, bytes.count, 0, XATTR_NOFOLLOW)
        guard count > 0 else { return nil }
        return try? PropertyListSerialization.propertyList(from: Data(bytes[..<count]), format: nil)
    }

    /// Whether it can show `app`, which was in front.
    func shows(_ app: FrontApp, _ source: any FrontApps) -> Bool {
        switch kind {
        case "window":
            // A window can be taken that lies behind. Two apps side by side often have windows of one
            // size, so where it lies counts too; only from the left, since the file does not say
            // whether it counts from the top or from the bottom.
            guard let rect else { return false }
            return source.surroundings(of: app).windows.contains {
                abs($0.width - rect.width) <= 1 && abs($0.height - rect.height) <= 1
                    && abs($0.minX - rect.minX) <= 1
            }
        case "display":
            // Each display is a file of its own, and the app may be on another.
            let around = source.surroundings(of: app)
            guard around.displays > 1 else { return true }
            guard let rect else { return false }
            return around.windows.contains { $0.intersects(rect) }
        default: return true
        }
    }
}
