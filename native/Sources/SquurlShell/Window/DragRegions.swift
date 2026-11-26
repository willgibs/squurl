import CoreGraphics
import Foundation
import SquurlModels

/// Window drag regions reported by the page. WKWebView has no `-webkit-app-region`, so the page
/// reports the rectangles of `[data-drag-region]` and `[data-no-drag]` elements and the web view
/// starts a window drag itself.
///
/// Coordinates are CSS pixels in the web view, origin top-left, which equal view points while
/// page zoom is 1 (magnification is off).
public struct DragRegions: Equatable, Sendable {
    public static let maxRects = 512

    public var drag: [CGRect]
    public var noDrag: [CGRect]

    public init(drag: [CGRect] = [], noDrag: [CGRect] = []) {
        self.drag = drag
        self.noDrag = noDrag
    }

    /// Inside some drag rectangle and outside every no-drag rectangle.
    public func isDraggable(at point: CGPoint) -> Bool {
        drag.contains { $0.contains(point) } && !noDrag.contains { $0.contains(point) }
    }

    /// Parses the `shell.setDragRegions` payload:
    /// `{"drag": [[x, y, w, h], …], "noDrag": [[x, y, w, h], …]}`.
    public static func decode(_ payload: String) throws(BridgeError) -> DragRegions {
        if let refusal = JSONGuard.check(payload) { throw .badRequest("the payload \(refusal)") }
        guard let object = try? JSONSerialization.jsonObject(with: Data(payload.utf8)),
            let dict = object as? [String: Any]
        else { throw .badRequest("expected {drag, noDrag}") }
        return DragRegions(
            drag: try rects(dict["drag"]), noDrag: try rects(dict["noDrag"]))
    }

    private static func rects(_ value: Any?) throws(BridgeError) -> [CGRect] {
        guard let value else { return [] }
        guard let list = value as? [[Double]], list.count <= maxRects else {
            throw .badRequest("rects must be at most \(maxRects) [x, y, w, h] arrays")
        }
        var out: [CGRect] = []
        for item in list {
            guard item.count == 4, item.allSatisfy(\.isFinite), item[2] >= 0, item[3] >= 0 else {
                throw .badRequest("each rect is [x, y, w, h] with finite, non-negative size")
            }
            if item[2] > 0, item[3] > 0 {
                out.append(CGRect(x: item[0], y: item[1], width: item[2], height: item[3]))
            }
        }
        return out
    }
}

/// What a double-click on a drag region does, following System Settings (Desktop & Dock,
/// "Double-click a window's title bar to").
public enum TitleBarDoubleClickAction: Equatable, Sendable {
    case zoom, minimize, none

    /// `AppleActionOnDoubleClick` values: `Maximize` (zoom), `Fill` (newer name, also zoom),
    /// `Minimize`, `None`. Missing means the system default, zoom.
    public init(defaultsValue: String?) {
        switch defaultsValue {
        case "Minimize": self = .minimize
        case "None": self = .none
        default: self = .zoom
        }
    }
}
