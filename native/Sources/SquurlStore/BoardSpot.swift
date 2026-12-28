import SquurlModels

/// Where a thing on a board is: its box, its order and its frame, and nothing of what it is. A type of
/// its own, so that it is never taken for the whole thing: written as one, it would empty it.
public struct BoardSpot: Sendable, Hashable {
    public let id: NodeID
    public var x: Double
    public var y: Double
    public var w: Double
    public var h: Double
    public var z: Double
    public var frameId: NodeID?

    public init(_ node: API.BoardNode) {
        (id, frameId) = (node.id, node.frameId)
        (x, y, w, h, z) = (node.x, node.y, node.w, node.h, node.z)
    }

    init(_ thing: BoardThing) {
        (id, frameId) = (thing.id, thing.frame)
        (x, y, w, h, z) = (thing.x, thing.y, thing.w, thing.h, thing.z)
    }
}

extension [BoardSpot] {
    public func paintOrder() -> [BoardSpot] {
        inPaintOrder(self, id: \.id, z: \.z, frame: \.frameId)
    }
}

/// What a layout does with one thing.
public enum BoardPut: Sendable {
    /// Puts it there new, or changes also what it is.
    case thing(API.BoardNode)
    /// Moves it.
    case spot(BoardSpot)

    public var spot: BoardSpot {
        switch self {
        case .thing(let node): BoardSpot(node)
        case .spot(let spot): spot
        }
    }
}
