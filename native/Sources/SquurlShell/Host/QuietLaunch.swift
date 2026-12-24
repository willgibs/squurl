import AppKit

/// Starts a copy nobody asked to see (`--smoke`, `--pictures`, `--off-screen`, `--bench`) without a
/// Dock icon from its first moment.
///
/// The system records what kind of app a process is as AppKit starts in it, from the process's own
/// copy of its Info.plist, and gives a regular one its place in the Dock. `setActivationPolicy` can
/// only come after that: with it alone, each such copy was a regular app for about a tenth of a
/// second. So the copy first writes in its own Info.plist, in memory, that it is an accessory. The
/// file in the bundle is the one people get, which belongs in the Dock, and is not touched.
///
/// This holds for a copy started by its path, as the scripts do. One that `open` or Finder starts
/// is recorded from the file, before it runs.
@MainActor
public enum QuietLaunch {
    /// What the system had recorded when AppKit had started, or nil for a copy a person started.
    private(set) static var recorded: NSApplication.ActivationPolicy?

    /// Before anything else asks for `NSApplication.shared`.
    public static func start(as policy: NSApplication.ActivationPolicy) {
        let info = CFBundleGetInfoDictionary(CFBundleGetMainBundle()) as AnyObject
        (info as? NSMutableDictionary)?["LSUIElement"] = true
        let app = NSApplication.shared
        recorded = NSRunningApplication.current.activationPolicy
        app.setActivationPolicy(policy)
    }

    /// The keys in an app's Info.plist that keep it out of the Dock, whatever they say.
    package static func outOfDock(_ info: NSDictionary) -> [String] {
        ["LSUIElement", "LSBackgroundOnly"].filter { info[$0] != nil }
    }

    /// The Info.plist in the bundle this process runs from, read from the file.
    package static var shipped: NSDictionary? {
        try? NSDictionary(
            contentsOf: Bundle.main.bundleURL.appending(path: "Contents/Info.plist"), error: ())
    }
}
