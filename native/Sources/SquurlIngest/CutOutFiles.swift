import CoreGraphics
import Foundation
import SquurlModels
import SquurlStore
import UniformTypeIdentifiers

/// The pictures of things that were taken out of theirs, beside the previews of the same item. Like
/// those they can be made again from the original at any time, and go with them.
public struct CutOutFiles: Sendable {
    /// The longer side of the whole picture each is kept at; the largest is the picture's own size.
    public static let sides = [512, 1536, 4096]
    /// So many files of one item are kept: some ways to lift it, each at three sizes.
    private static let most = 24
    private static let prefix = "cutout-"

    private let layout: DerivedLayout

    public init(package: LibraryPackage) { layout = DerivedLayout(package: package) }

    /// The smallest one there is of at least `side`.
    public func existing(_ id: ItemID, _ name: String, side: Int) -> URL? {
        guard let folder = layout.folder(for: id) else { return nil }
        for size in Self.sides where size >= side {
            for ext in DerivedLayout.extensions {
                let file = folder.appending(path: "\(Self.prefix)\(name)-\(size).\(ext)")
                if let inside = DerivedLayout.resolvedInside(file, root: layout.root) {
                    return inside
                }
            }
        }
        return nil
    }

    /// Writes it at every size it has: always under the largest, which says that all are there.
    public func write(_ image: CGImage, _ id: ItemID, _ name: String) throws {
        let folder = try layout.prepareFolder(for: id)
        let long = max(image.width, image.height)
        for size in Self.sides {
            let isLast = size == Self.sides.last
            guard isLast || size < long else { continue }
            let sized = try size < long ? Rendering.scaled(image, longEdge: size) : image
            let (bytes, ext) = try Self.bytes(sized)
            let file = folder.appending(path: "\(Self.prefix)\(name)-\(size).\(ext)")
            try bytes.write(to: file, options: .atomic)
        }
        sweep(folder)
    }

    /// A PNG to be handed on: every program reads its clear ground.
    public static func png(_ image: CGImage) throws -> Data {
        try DerivedEncoder.bytes(of: Rendering.normalized(image), as: .png, quality: 1)
    }

    private static func bytes(_ image: CGImage) throws -> (Data, String) {
        let image = try Rendering.normalized(image)
        if let bytes = HEICEncoder.standard?(image, quality: 0.88) { return (bytes, "heic") }
        return (try DerivedEncoder.bytes(of: image, as: .png, quality: 1), "png")
    }

    private func sweep(_ folder: URL) {
        let files = FileManager.default
        let key = URLResourceKey.contentModificationDateKey
        let there = (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: [key]))
        let mine = (there ?? []).filter { $0.lastPathComponent.hasPrefix(Self.prefix) }
        guard mine.count > Self.most else { return }
        let old = mine.sorted {
            let date = { (url: URL) in
                (try? url.resourceValues(forKeys: [key]))?.contentModificationDate ?? .distantPast
            }
            return date($0) < date($1)
        }
        for file in old.prefix(mine.count - Self.most) { try? files.removeItem(at: file) }
    }
}
