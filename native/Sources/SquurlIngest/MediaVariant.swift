import Foundation
import SquurlModels

/// The files the interface can ask for. `original` is the stored file; the rest live under
/// `derived/` and can be rebuilt at any time.
public enum MediaVariant: String, Sendable, Hashable, CaseIterable {
    case original, thumb256, thumb768, thumb1536, poster

    /// The long edge, in pixels, of a thumbnail variant.
    public var longEdge: Int? {
        switch self {
        case .thumb256: 256
        case .thumb768: 768
        case .thumb1536: 1536
        case .original, .poster: nil
        }
    }

    public static let thumbnails: [MediaVariant] = [.thumb256, .thumb768, .thumb1536]
}

/// Name of the module and the prefix of its job kinds.
public enum SquurlIngest {
    public static let name = "ingest"
    /// Every job this module queues starts with this.
    public static let jobPrefix = "ingest."
}
