import Foundation
import WebKit

/// Private WebKit feature-flag access. Not App Store safe; Squurl never ships there.
/// `+[WKPreferences _features]` lists `_WKFeature` objects; `-[WKPreferences _setEnabled:forFeature:]` toggles one.
enum PrivatePrefs {
    static func allFeatures() -> [NSObject] {
        var out: [NSObject] = []
        for selName in ["_features", "_experimentalFeatures", "_internalDebugFeatures"] {
            let sel = NSSelectorFromString(selName)
            guard (WKPreferences.self as AnyObject).responds(to: sel),
                  let arr = (WKPreferences.self as AnyObject).perform(sel)?.takeUnretainedValue() as? [NSObject]
            else { continue }
            for f in arr where !out.contains(where: { key(of: $0) == key(of: f) }) { out.append(f) }
        }
        return out
    }

    static func key(of feature: NSObject) -> String { (feature.value(forKey: "key") as? String) ?? "?" }

    static func isEnabled(_ prefs: WKPreferences, key k: String) -> Bool? {
        guard let f = allFeatures().first(where: { key(of: $0) == k }) else { return nil }
        let sel = NSSelectorFromString("_isEnabledForFeature:")
        guard prefs.responds(to: sel) else { return nil }
        typealias Fn = @convention(c) (AnyObject, Selector, AnyObject) -> Bool
        return unsafeBitCast(prefs.method(for: sel), to: Fn.self)(prefs, sel, f)
    }

    @discardableResult
    static func set(_ prefs: WKPreferences, key k: String, enabled: Bool) -> Bool {
        guard let f = allFeatures().first(where: { key(of: $0) == k }) else { return false }
        let sel = NSSelectorFromString("_setEnabled:forFeature:")
        guard prefs.responds(to: sel) else { return false }
        typealias Fn = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
        unsafeBitCast(prefs.method(for: sel), to: Fn.self)(prefs, sel, enabled, f)
        return true
    }

    /// Feature keys related to frame pacing, for the report.
    static func frameRelated(_ prefs: WKPreferences) -> [String: Any] {
        var d: [String: Any] = [:]
        for f in allFeatures() {
            let k = key(of: f)
            if k.range(of: "FPS|FrameRate|Animation|RenderingUpdate|DisplayLink|UISideCompositing|Threaded", options: .regularExpression) != nil {
                d[k] = isEnabled(prefs, key: k).map { $0 as Any } ?? NSNull()
            }
        }
        return d
    }
}
