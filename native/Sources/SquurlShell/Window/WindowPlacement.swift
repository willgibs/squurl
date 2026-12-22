import CoreGraphics
import Foundation
import SquurlIPC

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

    /// How much of the title bar must be on one screen, across, for the window to count as on
    /// that screen: enough to grab and drag back.
    static let reachable: CGFloat = 40
    /// The height of the strip at the top of the frame that is the title bar.
    static let titleBar: CGFloat = 28
    /// No screen is this far from the origin or this large; a saved number past it is damage.
    static let largest: Double = 1_000_000

    /// Where a saved frame opens. Unchanged when its title bar is reachable on a connected screen
    /// (the whole strip inside that screen top to bottom, and at least `reachable` of it across)
    /// and it fits that screen; otherwise brought onto `primary`, no larger than it, and centred
    /// there. Every rect is a screen's visible frame (without the menu bar and Dock). Never
    /// smaller than `minimum`: a kept frame under it (saved while the minimum was smaller) grows
    /// to it from its top-left corner when the grown frame still lies inside its screen, and is
    /// refitted otherwise.
    public static func restore(
        _ saved: CGRect, screens: [CGRect], primary: CGRect, minimum: CGSize = .zero
    ) -> CGRect {
        let titleBar = CGRect(
            x: saved.minX, y: saved.maxY - Self.titleBar, width: saved.width, height: Self.titleBar)
        let home = screens.first { screen in
            let overlap = titleBar.intersection(screen)
            return !overlap.isNull && overlap.width >= reachable
                && overlap.height >= Self.titleBar
        }
        if let home, saved.width <= home.width, saved.height <= home.height {
            if saved.width >= minimum.width, saved.height >= minimum.height { return saved }
            let width = max(saved.width, minimum.width)
            let height = max(saved.height, minimum.height)
            let grown = CGRect(
                x: saved.minX, y: saved.maxY - height, width: width, height: height)
            if home.contains(grown) { return grown }
        }
        let size = CGSize(
            width: max(minimum.width, min(saved.width, primary.width)),
            height: max(minimum.height, min(saved.height, primary.height)))
        return CGRect(
            x: (primary.midX - size.width / 2).rounded(),
            y: (primary.midY - size.height / 2).rounded(),
            width: size.width, height: size.height)
    }

    /// Where the window opens when nothing is saved: `centered`, the default size in the middle of
    /// `screen`'s visible frame, or no larger than that frame where the default does not fit.
    static func first(_ centered: CGRect, on screen: CGRect, minimum: CGSize = .zero) -> CGRect {
        guard centered.width > screen.width || centered.height > screen.height else {
            return centered
        }
        return restore(centered, screens: [screen], primary: screen, minimum: minimum)
    }

    /// Finite numbers, none past `largest`, and a size: a frame a window can have.
    private var isUsable: Bool {
        [x, y, width, height].allSatisfy { $0.isFinite && abs($0) <= Self.largest }
            && width >= 1 && height >= 1
    }

    /// The file the placement is kept in, in `supportFolder`.
    public static func file(in supportFolder: URL) -> URL {
        supportFolder.appending(path: "window.json")
    }

    /// The saved placement, or nil when there is none or it is not a usable frame (the first
    /// launch, or a damaged file): the window then opens at its default.
    public static func load(from file: URL) -> WindowPlacement? {
        // A regular file of this user's only, opened without following a link and without
        // blocking (a FIFO), and read no further than a placement could be.
        let folder = file.deletingLastPathComponent().path(percentEncoded: false)
        guard
            case .data(let data) = PrivateFile.read(
                supportFolder: folder, [file.lastPathComponent], maxBytes: 4096),
            let placement = try? JSONDecoder().decode(WindowPlacement.self, from: data),
            placement.isUsable
        else { return nil }
        return placement
    }

    /// Writes the placement whole (atomically); a failure only costs the next launch its frame.
    /// One that `load` would refuse is not written: it would only replace a good one.
    public func save(to file: URL) {
        guard isUsable else { return }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(self) else { return }
        // Atomic: a new file renamed over the old one (or over a link in its place, never
        // through it). Only this user may write it, as `load` asks.
        guard (try? data.write(to: file, options: .atomic)) != nil else { return }
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: file.path(percentEncoded: false))
    }
}
