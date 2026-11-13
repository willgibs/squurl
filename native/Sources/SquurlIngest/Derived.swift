import Foundation
import SquurlModels
import SquurlStore

/// Where derived files live: `derived/<last two id characters>/<item id>/<variant>.<ext>`.
/// Sharded so no folder grows past a few hundred entries.
struct DerivedLayout: Sendable {
    let package: LibraryPackage

    func folder(for id: ItemID) -> URL {
        let shard = String(id.rawValue.suffix(2))
        return package.derivedURL.appending(path: shard, directoryHint: .isDirectory)
            .appending(path: id.rawValue, directoryHint: .isDirectory)
    }

    func file(_ id: ItemID, _ variant: MediaVariant, ext: String) -> URL {
        folder(for: id).appending(path: "\(variant.rawValue).\(ext)")
    }

    /// The existing file for a variant, trying HEIC then the JPEG fallback.
    func existing(_ id: ItemID, _ variant: MediaVariant) -> URL? {
        for ext in ["heic", "jpg"] {
            let url = file(id, variant, ext: ext)
            if FileManager.default.fileExists(atPath: url.path) { return url }
        }
        return nil
    }

    /// Removes other extensions of a variant after a new one was written.
    func removeStale(_ id: ItemID, _ variant: MediaVariant, keeping ext: String) {
        for other in ["heic", "jpg"] where other != ext {
            try? FileManager.default.removeItem(at: file(id, variant, ext: other))
        }
    }
}
