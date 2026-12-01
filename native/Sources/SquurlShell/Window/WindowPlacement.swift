import CoreGraphics
import Foundation

/// The main window's frame and zoomed state, kept in `window.json` in the support folder, so each
/// copy of the app (one per support folder) keeps its own and a check on a temporary folder never
/// writes the person's. Not the window's frame autosave: that writes the app's preferences domain,
/// which every copy shares and no sandboxed run can redirect, and it does not keep the zoomed
/// state. `frame` is the unzoomed frame, in screen coordinates (origin bottom-left).
public struct WindowPlacement: Codable, Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double
    public var zoomed: Bool

    public init(frame: CGRect, zoomed: Bool) {
        x = frame.minX
        y = frame.minY
        width = frame.width
        height = frame.height
        self.zoomed = zoomed
    }

    public var frame: CGRect { CGRect(x: x, y: y, width: width, height: height) }

    /// How much of a frame must be on a screen, both ways, for it to count as on that screen:
    /// enough to grab and drag back.
    static let reachable: CGFloat = 40

    /// Where a saved frame opens. Unchanged when it is on a connected screen and fits that
    /// screen; otherwise brought onto `primary`, no larger than it, and centred there. Every rect
    /// is a screen's visible frame (without the menu bar and Dock). Never smaller than `minimum`.
    public static func restore(
        _ saved: CGRect, screens: [CGRect], primary: CGRect, minimum: CGSize = .zero
    ) -> CGRect {
        let home = screens.first { screen in
            let overlap = saved.intersection(screen)
            return !overlap.isNull && overlap.width >= reachable && overlap.height >= reachable
        }
        if let home, saved.width <= home.width, saved.height <= home.height { return saved }
        let size = CGSize(
            width: max(minimum.width, min(saved.width, primary.width)),
            height: max(minimum.height, min(saved.height, primary.height)))
        return CGRect(
            x: (primary.midX - size.width / 2).rounded(),
            y: (primary.midY - size.height / 2).rounded(),
            width: size.width, height: size.height)
    }

    /// The file the placement is kept in, in `supportFolder`.
    public static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "window.json")
    }

    /// The saved placement, or nil when there is none or it is not a usable frame (the first
    /// launch, or a damaged file): the window then opens at its default.
    public static func load(from file: URL) -> WindowPlacement? {
        guard let data = try? Data(contentsOf: file, options: .uncached), data.count < 4096,
            let placement = try? JSONDecoder().decode(WindowPlacement.self, from: data),
            [placement.x, placement.y, placement.width, placement.height].allSatisfy(\.isFinite),
            placement.width >= 1, placement.height >= 1
        else { return nil }
        return placement
    }

    /// Writes the placement whole (atomically); a failure only costs the next launch its frame.
    public func save(to file: URL) {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(self) else { return }
        try? data.write(to: file, options: .atomic)
    }
}
