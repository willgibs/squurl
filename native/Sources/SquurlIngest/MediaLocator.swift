import Foundation
import SquurlModels
import SquurlStore

/// Turns an item id and a variant name into a file, or nil when there is none (yet). Never
/// returns a path outside the library package, whatever the database or the disk holds: an
/// original must resolve below `originals/`, a derived file below `derived/`, symlinks
/// resolved, and the URL returned is the resolved one. The shell lane wraps this in its
/// `MediaResolver`.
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
        guard ItemID(id.rawValue) != nil else { return nil }
        switch variant {
        case .original:
            guard let candidate = try? await store.originalFileURL(for: id) else { return nil }
            return DerivedLayout.resolvedInside(candidate, root: store.package.originalsURL)
        default:
            return layout.existing(id, variant)
        }
    }

    /// What the originals of `items` are called; malformed ids and those that are not there have no
    /// entry.
    public func names(of items: [String]) async -> [String: OriginalNames] {
        let names = (try? await store.originalNames(of: items.compactMap { ItemID($0) })) ?? [:]
        return Dictionary(uniqueKeysWithValues: names.map { ($0.rawValue, $1) })
    }

    /// Whether `url`, with symlinks resolved, is a regular file below `root`.
    static func isInside(_ url: URL, root: URL) -> Bool {
        DerivedLayout.resolvedInside(url, root: root) != nil
    }
}
