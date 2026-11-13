import AppKit
import OSLog
import WebKit

/// Lifts WKWebView's 60 Hz cap on main-thread rendering (rAF, React-driven motion).
///
/// On macOS 26 WebKit's `PreferPageRenderingUpdatesNear60FPSEnabled` feature defaults to true,
/// which pins `requestAnimationFrame` to 60 Hz on a 120 Hz display. Turning it off measured
/// 119-120 fps (docs/spikes/shell.md). It is private API, reached through
/// `+[WKPreferences _features]` and `-[WKPreferences _setEnabled:forFeature:]`. If WebKit renames
/// the key the override silently stops working, so `apply` reads the value back and reports a
/// status, and the host logs a loud line whenever it is not `.applied`.
@MainActor
public enum FrameRateOverride {
    public static let featureKey = "PreferPageRenderingUpdatesNear60FPSEnabled"

    public enum Status: String, Sendable {
        case applied
        /// No feature with that key: WebKit probably renamed or removed it.
        case featureNotFound
        /// The private selectors are gone.
        case apiMissing
        /// The setter ran but reading back still shows the cap.
        case didNotStick

        public var isApplied: Bool { self == .applied }
    }

    private static let log = Logger(subsystem: "com.squurl.app", category: "frame-rate")

    /// Turns the cap off on `preferences`. Call on the configuration before creating the view.
    public static func apply(to preferences: WKPreferences) -> Status {
        guard let feature = feature(named: featureKey) else { return .featureNotFound }
        let setter = NSSelectorFromString("_setEnabled:forFeature:")
        guard preferences.responds(to: setter) else { return .apiMissing }
        typealias Setter = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
        unsafeBitCast(preferences.method(for: setter), to: Setter.self)(
            preferences, setter, false, feature)
        return verify(preferences)
    }

    /// Reads the feature back: `.applied` only if the 60 Hz preference is now off.
    public static func verify(_ preferences: WKPreferences) -> Status {
        guard let feature = feature(named: featureKey) else { return .featureNotFound }
        let getter = NSSelectorFromString("_isEnabledForFeature:")
        guard preferences.responds(to: getter) else { return .apiMissing }
        typealias Getter = @convention(c) (AnyObject, Selector, AnyObject) -> Bool
        let enabled = unsafeBitCast(preferences.method(for: getter), to: Getter.self)(
            preferences, getter, feature)
        return enabled ? .didNotStick : .applied
    }

    /// Logs the outcome. A failure is an error-level line on both the unified log and stderr, so
    /// it shows in Console, in `log stream` and in a terminal launch.
    public static func report(_ status: Status) {
        if status.isApplied {
            log.info("120 Hz override applied (\(featureKey, privacy: .public) = false)")
            return
        }
        let line =
            "squurl: 120 Hz override NOT applied (\(status.rawValue)); the interface will render "
            + "at 60 Hz. Check whether WebKit renamed \(featureKey)."
        log.error("\(line, privacy: .public)")
        FileHandle.standardError.write(Data((line + "\n").utf8))
    }

    private static func feature(named key: String) -> NSObject? {
        let type = WKPreferences.self as AnyObject
        for selectorName in ["_features", "_experimentalFeatures", "_internalDebugFeatures"] {
            let selector = NSSelectorFromString(selectorName)
            guard type.responds(to: selector),
                let list = type.perform(selector)?.takeUnretainedValue() as? [NSObject]
            else { continue }
            if let match = feature(in: list, key: key) { return match }
        }
        return nil
    }

    /// The feature whose `key` is `key`. Uses KVC, which raises (and crashes) on an object
    /// without that property, so a future WebKit that changes `_WKFeature` must not get there.
    static func feature(in list: [NSObject], key: String) -> NSObject? {
        let getter = NSSelectorFromString("key")
        return list.first { $0.responds(to: getter) && ($0.value(forKey: "key") as? String) == key }
    }
}

/// Native frame probe (`SQUURL_FRAME_PROBE=1`). Page timers are clamped to 1 ms and custom
/// schemes cannot be cross-origin isolated, so frame pacing is measured with a display link on
/// the web view. Logs ticks per second and interval percentiles once a second.
@MainActor
public final class FrameProbe: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private var intervals: [Double] = []
    private var windowStart: CFTimeInterval = 0
    private weak var view: NSView?
    private let log = Logger(subsystem: "com.squurl.app", category: "frame-probe")

    public func start(on view: NSView) {
        self.view = view
        let link = view.displayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    public func stop() {
        link?.invalidate()
        link = nil
    }

    @objc private func tick(_ link: CADisplayLink) {
        let now = link.timestamp
        if last > 0 { intervals.append((now - last) * 1000) }
        last = now
        if windowStart == 0 { windowStart = now }
        guard now - windowStart >= 1 else { return }
        let sorted = intervals.sorted()
        func percentile(_ p: Double) -> Double {
            sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * p))]
        }
        let fps = Double(intervals.count) / (now - windowStart)
        let screenMax = view?.window?.screen?.maximumFramesPerSecond ?? 0
        let line = String(
            format: "frame-probe: %.1f fps (screen max %d), p50 %.2f ms, p95 %.2f ms, max %.2f ms",
            fps, screenMax, percentile(0.5), percentile(0.95), sorted.last ?? 0)
        log.info("\(line, privacy: .public)")
        print(line)
        intervals.removeAll(keepingCapacity: true)
        windowStart = now
    }
}
