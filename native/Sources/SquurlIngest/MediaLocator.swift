import Foundation
import SquurlModels
import SquurlStore

/// Turns an item id and a variant name into a file, or nil when there is none (yet). Never
/// returns a path outside the library package, whatever the database or the disk holds. The
/// shell lane wraps this in its `MediaResolver`.
public struct MediaLocator: Sendable {
    private let store: LibraryStore
    private let layout: DerivedLayout

    public init(store: LibraryStore) {
        self.store = store
        self.layout = DerivedLayout(package: store.package)
    }

    /// For untrusted input (a URL from the page). Unknown variants and malformed ids give nil.
    public func locate(item: String, variant: String) async -> URL? {
        guard let id = ItemID(item), let variant = MediaVariant(rawValue: variant) else {
            return nil
        }
        return await locate(id, variant)
    }

    public func locate(_ id: ItemID, _ variant: MediaVariant) async -> URL? {
        let candidate: URL?
        switch variant {
        case .original: candidate = try? await store.originalFileURL(for: id)
        default: candidate = layout.existing(id, variant)
        }
        guard let candidate, Self.isInside(candidate, root: store.package.root) else {
            return nil
        }
        return candidate
    }

    /// Whether `url`, with symlinks resolved, is a regular file below `root`.
    static func isInside(_ url: URL, root: URL) -> Bool {
        let base = root.resolvingSymlinksInPath().standardizedFileURL.path + "/"
        let resolved = url.resolvingSymlinksInPath().standardizedFileURL
        guard resolved.path.hasPrefix(base) else { return false }
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: resolved.path, isDirectory: &isDirectory)
            && !isDirectory.boolValue
    }
}
