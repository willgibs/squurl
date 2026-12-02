import Foundation
import SquurlModels

/// Where the running app sits: what `app.info` reports and what the browser extension's
/// manifests wait on.
public enum AppPlace {
    /// Why the app at `url` (its bundle, or a folder inside it) runs from a place that will
    /// vanish, or nil when it stays put. Checked in this order: translocated by Gatekeeper,
    /// inside a temporary folder, on a read-only disk image. `readOnly` tells whether the volume
    /// holding a URL is read-only; tests give their own.
    public static func transient(
        _ url: URL,
        readOnly: (URL) -> Bool = {
            (try? $0.resourceValues(forKeys: [.volumeIsReadOnlyKey]))?.volumeIsReadOnly == true
        }
    ) -> API.TransientPlace? {
        let given = url.path(percentEncoded: false)
        var paths = [given]
        if let real = realpath(given, nil) {
            paths.append(String(cString: real))
            free(real)
        }
        if paths.contains(where: { $0.split(separator: "/").contains("AppTranslocation") }) {
            return .translocated
        }
        let temporary = FileManager.default.temporaryDirectory.path(percentEncoded: false)
        let roots = ["/private/var/folders/", "/var/folders/", "/private/tmp/", "/tmp/", temporary]
        if paths.contains(where: { path in roots.contains { path.hasPrefix($0) } }) {
            return .temporary
        }
        if paths.contains(where: { $0.hasPrefix("/Volumes/") }), readOnly(url) {
            return .diskImage
        }
        return nil
    }

    /// The bundle's own build number (`CFBundleVersion`), or nil when it has none the contract
    /// allows (1 to 32 characters).
    public static func build(of bundle: URL) -> String? {
        guard
            let build = Bundle(url: bundle)?.object(forInfoDictionaryKey: "CFBundleVersion")
                as? String, (1...32).contains(build.unicodeScalars.count)
        else { return nil }
        return build
    }
}
